import { Router } from "express";
import { db, nowIso, transaction } from "../db.ts";
import { sendMail } from "../lib/mailer.ts";
import {
  CODE_LENGTH,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  checkCode,
  isSchoolEmail,
  issueCode,
  resendWaitSeconds,
  verificationEmail,
} from "../lib/verification.ts";
import { hashPassword, issueToken, newId, verifyPassword } from "../lib/crypto.ts";
import {
  HttpError,
  asyncHandler,
  badRequest,
  conflict,
  optionalString,
  requireString,
  tooManyRequests,
  unauthorized,
} from "../lib/http.ts";
import {
  MAX_PASSWORD_INPUT,
  checkPassword,
  passwordProblemMessage,
} from "../lib/passwordPolicy.ts";
import type { PasswordContext } from "../lib/passwordPolicy.ts";
import {
  RESET_TTL_MS,
  cancelResetTokens,
  findResetToken,
  issueResetToken,
  resetCoolingDown,
  resetEmail,
  resetLink,
  hasPassword,
  noteSsoNotice,
  spendResetToken,
  ssoNoticeCoolingDown,
  ssoOnlyEmail,
} from "../lib/passwordReset.ts";
import { emailKey, rateLimit } from "../lib/rateLimit.ts";
import { initialsFor } from "../lib/text.ts";
import { currentUser, loadUserById, requireAuth, tokenVersionFor } from "../middleware/auth.ts";
import { ScreenSettings } from "../domain/ScreenSettings.ts";

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Credential endpoints are the only ones worth guessing at, so they are the
 * only ones throttled. Keyed on IP + email so one attacker cannot lock out an
 * account they do not own by hammering it from elsewhere.
 */
const credentialLimiter = rateLimit({ limit: 10, windowMs: 15 * 60_000, keyFor: emailKey });
const signupLimiter = rateLimit({ limit: 5, windowMs: 60 * 60_000 });
// Runs behind requireAuth, so the signed-in account is the natural bucket.
const passwordLimiter = rateLimit({
  limit: 10,
  windowMs: 15 * 60_000,
  keyFor: (req) => req.user?.id ?? req.ip ?? "unknown",
});
// TM09-138: the guess cap on each code is the real defence; these keep a
// signed-in account from hammering the endpoints around it.
const verifyLimiter = rateLimit({
  limit: 10,
  windowMs: 15 * 60_000,
  keyFor: (req) => req.user?.id ?? req.ip ?? "unknown",
});
// TM09-135: keyed on IP + email like sign-in, so asking for someone else's
// reset cannot use up yours. The reset itself carries a 256-bit token, which
// cannot be guessed, so its limiter only stops hammering; it is generous
// because a whole campus can share one public IP.
const forgotLimiter = rateLimit({ limit: 5, windowMs: 60 * 60_000, keyFor: emailKey });
const resetLimiter = rateLimit({ limit: 30, windowMs: 15 * 60_000 });
const resendLimiter = rateLimit({
  limit: 5,
  windowMs: 60 * 60_000,
  keyFor: (req) => req.user?.id ?? req.ip ?? "unknown",
});

/**
 * TM09-135: refuses a new password that breaks the policy, naming the field
 * and the reason so the form can show it in the right place.
 */
function assertPasswordPolicy(password: string, field: string, context: PasswordContext): void {
  const problem = checkPassword(password, context);
  if (problem) {
    throw new HttpError(400, passwordProblemMessage(problem), {
      field,
      code: `password_${problem}`,
    });
  }
}

/** Emails a fresh code. Returns false rather than throwing when delivery fails. */
async function emailCode(userId: string, email: string): Promise<boolean> {
  const mail = verificationEmail(issueCode(userId));
  try {
    await sendMail({ to: email, ...mail });
    return true;
  } catch (err) {
    console.error("[verify] could not send the verification email:", err);
    return false;
  }
}

authRouter.post(
  "/register",
  signupLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = requireString(body, "email", { min: 5, max: 254 }).toLowerCase();
    const password = requireString(body, "password", { min: 1, max: MAX_PASSWORD_INPUT });
    const name = requireString(body, "name", { min: 2, max: 80 });
    const university = optionalString(body, "university", "Syracuse University", 120);
    const bio = optionalString(body, "bio", "", 600);

    if (!EMAIL_RE.test(email)) throw badRequest("Enter a valid email address");
    assertPasswordPolicy(password, "password", { email, name });

    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) throw conflict("An account with that email already exists");

    const id = newId("usr");
    const createdAt = nowIso();
    // TM09-138: nobody starts verified. A .edu address earns it by entering
    // the code emailed to it (POST /verify); until then they can browse and
    // save, but not post or message.
    const verified = 0;

    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, university, bio,
                          avatar_initials, verified, rating, review_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    ).run(id, email, name, hashPassword(password), university, bio, initialsFor(name), verified, createdAt);

    const settings = new ScreenSettings(id);
    settings.payload.university = university;
    settings.storeData();

    const schoolEmail = isSchoolEmail(email);
    const emailSent = schoolEmail ? await emailCode(id, email) : false;

    res.status(201).json({
      token: issueToken(id, email, 0),
      user: loadUserById(id),
      verification: { required: true, schoolEmail, emailSent },
    });
  }),
);

/* ------------------------------------------------------- email verification */

authRouter.post(
  "/verify",
  requireAuth,
  verifyLimiter,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    if (user.verified) {
      res.json({ ok: true, user });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const code = requireString(body, "code", { min: 1, max: 20 }).replace(/\s+/g, "");
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) {
      throw badRequest(`Enter the ${CODE_LENGTH}-digit code from your email`);
    }

    const result = checkCode(user.id, code);
    switch (result.kind) {
      case "ok":
        res.json({ ok: true, user: loadUserById(user.id) });
        return;
      case "wrong":
        throw new HttpError(400, `That code isn't right. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left.`, {
          code: "code_wrong",
          attemptsLeft: result.attemptsLeft,
        });
      case "locked":
        throw new HttpError(400, `Too many wrong codes. Send a new code to try again.`, {
          code: "code_locked",
          maxAttempts: MAX_ATTEMPTS,
        });
      case "expired":
        throw new HttpError(400, "That code has expired. Send a new one.", { code: "code_expired" });
      case "none":
        throw new HttpError(400, "No code has been sent yet. Send one first.", { code: "code_none" });
    }
  }),
);

authRouter.post(
  "/verify/resend",
  requireAuth,
  resendLimiter,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    if (user.verified) throw badRequest("Your email is already verified");
    if (!isSchoolEmail(user.email)) {
      throw badRequest("Only school (.edu) email addresses can be verified");
    }

    const wait = resendWaitSeconds(user.id);
    if (wait > 0) throw tooManyRequests("Wait a moment before asking for another code", wait);

    if (!(await emailCode(user.id, user.email))) {
      // 500, not 502/503: the web app reads those as "server unreachable".
      throw new HttpError(500, "We couldn't send the email right now. Try again shortly.", {
        code: "email_failed",
      });
    }
    res.json({ ok: true, retryAfterSeconds: RESEND_COOLDOWN_MS / 1000 });
  }),
);

authRouter.post(
  "/login",
  credentialLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = requireString(body, "email", { min: 5, max: 254 }).toLowerCase();
    // Sign-in never applies the policy: an account made under the old 8-character
    // rule must still be able to sign in. The limit is the transport guard,
    // which a 200-character password of emoji fits.
    const password = requireString(body, "password", { min: 1, max: MAX_PASSWORD_INPUT });

    const row = db
      .prepare("SELECT id, password_hash, token_version FROM users WHERE email = ?")
      .get(email) as { id: string; password_hash: string; token_version: number } | undefined;

    // Same message either way so the endpoint can't be used to enumerate accounts.
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw unauthorized("Email or password is incorrect");
    }

    res.json({
      token: issueToken(row.id, email, row.token_version),
      user: loadUserById(row.id),
    });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: currentUser(req) });
  }),
);

authRouter.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const body = req.body as Record<string, unknown>;
    // A field that is sent is checked the way registration checks it, so a
    // PATCH cannot leave an account with a blank name or university that
    // POST /register would have refused. A field that is not sent is kept.
    const name =
      body.name === undefined ? user.name : requireString(body, "name", { min: 2, max: 80 });
    const university =
      body.university === undefined
        ? user.university
        : requireString(body, "university", { min: 2, max: 120 });
    // The bio is optional, so "" or null clears it. optionalString() alone
    // reads "" as "keep the old one", which made a bio impossible to remove.
    const bio =
      body.bio === undefined
        ? user.bio
        : body.bio === null || body.bio === ""
          ? ""
          : optionalString(body, "bio", "", 600);

    db.prepare(
      "UPDATE users SET name = ?, bio = ?, university = ?, avatar_initials = ? WHERE id = ?",
    ).run(name, bio, university, initialsFor(name), user.id);

    res.json({ user: loadUserById(user.id) });
  }),
);

authRouter.post(
  "/password",
  requireAuth,
  passwordLimiter,
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const body = req.body as Record<string, unknown>;
    const current = requireString(body, "currentPassword", { min: 1, max: MAX_PASSWORD_INPUT });
    const next = requireString(body, "newPassword", { min: 1, max: MAX_PASSWORD_INPUT });

    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as
      | { password_hash: string }
      | undefined;
    // 400, not 401. The session is fine; only the form field is wrong. The web
    // client treats any 401 as "signed out" and drops the token, so a typo
    // here would otherwise sign the person out of the app.
    if (!row || !verifyPassword(current, row.password_hash)) {
      throw badRequest("Current password is incorrect");
    }
    assertPasswordPolicy(next, "newPassword", { email: user.email, name: user.name });

    // Bumping token_version invalidates every token issued so far, so a
    // password change signs out other devices. The caller gets a fresh token
    // in exchange and stays signed in here.
    db.prepare(
      "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
    ).run(hashPassword(next), user.id);

    // A link emailed before the change must not undo it.
    cancelResetTokens(user.id);

    res.json({ ok: true, token: issueToken(user.id, user.email, tokenVersionFor(user.id) ?? 0) });
  }),
);

/* ---------------------------------------------------- password reset (TM09-135) */

authRouter.post(
  "/password/forgot",
  forgotLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = requireString(body, "email", { min: 5, max: 254 }).toLowerCase();
    if (!EMAIL_RE.test(email)) throw badRequest("Enter a valid email address");

    const row = db.prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
      | { id: string; password_hash: string }
      | undefined;
    // At most one email a minute per account, of either kind, so the form
    // cannot be used to fill someone's inbox.
    let mail: { subject: string; text: string } | null = null;
    if (row && hasPassword(row.password_hash)) {
      if (!resetCoolingDown(row.id)) mail = resetEmail(resetLink(issueResetToken(row.id)));
    } else if (row && !ssoNoticeCoolingDown(row.id)) {
      // An account made through Microsoft sign-in gets no link: see ssoOnlyEmail().
      noteSsoNotice(row.id);
      mail = ssoOnlyEmail();
    }
    if (mail) {
      // Not awaited: waiting on the mail server only for real accounts would
      // let the response time say which addresses have one.
      void sendMail({ to: email, ...mail }).catch((err) => {
        console.error("[reset] could not send the reset email:", err);
      });
    }

    // The same answer whether or not the address has an account.
    res.json({ ok: true, expiresInMinutes: RESET_TTL_MS / 60_000 });
  }),
);

authRouter.post(
  "/password/reset",
  resetLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const token = requireString(body, "token", { min: 20, max: 200 });
    const next = requireString(body, "newPassword", { min: 1, max: MAX_PASSWORD_INPUT });

    const found = findResetToken(token);
    if (found.kind === "expired") {
      throw new HttpError(400, "This reset link has expired. Ask for a new one.", { code: "reset_expired" });
    }
    if (found.kind === "invalid") {
      throw new HttpError(400, "This reset link isn't valid any more. Ask for a new one.", {
        code: "reset_invalid",
      });
    }

    const user = loadUserById(found.userId);
    if (!user) throw new HttpError(400, "This reset link isn't valid any more.", { code: "reset_invalid" });
    // Checked before the token is spent, so a refused password can be retried
    // with the same link.
    assertPasswordPolicy(next, "newPassword", { email: user.email, name: user.name });

    transaction(() => {
      if (!spendResetToken(token)) {
        throw new HttpError(400, "This reset link has already been used.", { code: "reset_invalid" });
      }
      // Bumping token_version signs out every session, including whoever
      // knew the old password.
      db.prepare(
        "UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?",
      ).run(hashPassword(next), user.id);
    });

    res.json({
      ok: true,
      token: issueToken(user.id, user.email, tokenVersionFor(user.id) ?? 0),
      user: loadUserById(user.id),
    });
  }),
);

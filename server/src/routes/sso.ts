import { Router } from "express";
import type { Response } from "express";
import { config } from "../config.ts";
import { db, nowIso } from "../db.ts";
import { issueToken, newId } from "../lib/crypto.ts";
import { asyncHandler, badRequest, requireString, unauthorized } from "../lib/http.ts";
import { rateLimit } from "../lib/rateLimit.ts";
import {
  TX_COOKIE,
  SsoError,
  allowedEmail,
  assertAllowedDomain,
  buildAuthorizeUrl,
  createHandoff,
  exchangeCode,
  fetchJwks,
  newTransaction,
  openTransaction,
  readCookie,
  redeemHandoff,
  sealTransaction,
  txCookie,
  verifyIdToken,
} from "../lib/sso.ts";
import { initialsFor } from "../lib/text.ts";
import { loadUserById, tokenVersionFor } from "../middleware/auth.ts";
import { ScreenSettings } from "../domain/ScreenSettings.ts";

/**
 * TM09-132: Microsoft SSO for Syracuse accounts.
 *
 *   GET  /config    what the sign-in page should offer
 *   GET  /start     begins the flow (redirects to Microsoft, or in dev mode
 *                   straight to the app with a stand-in identity)
 *   GET  /callback  Microsoft's redirect target; verifies, finds or creates the
 *                   account, then redirects to the web app with a one-time code
 *   POST /exchange  trades that code for a normal session token
 */
export const ssoRouter = Router();

/** Stored in password_hash for accounts that have no password. Not a scrypt
 *  hash, so verifyPassword() rejects it for every input. */
const NO_PASSWORD = "sso$none";

const startLimiter = rateLimit({ limit: 20, windowMs: 15 * 60_000 });
const exchangeLimiter = rateLimit({ limit: 30, windowMs: 15 * 60_000 });

/** Fixed error codes only: the page maps them to copy, nothing from Microsoft is echoed. */
function failToApp(res: Response, code: string): void {
  res.setHeader("Set-Cookie", txCookie("", 0));
  res.redirect(`${config.appUrl}/signin?sso_error=${code}`);
}

function completeToApp(res: Response, userId: string): void {
  res.setHeader("Set-Cookie", txCookie("", 0));
  res.redirect(`${config.appUrl}/sso/complete?code=${createHandoff(userId)}`);
}

/**
 * The account for a verified address. An existing account with that email is
 * signed in as-is: the address was proven by the tenant, and a student who
 * registered with a password first should not end up with two accounts.
 */
function findOrCreateUser(email: string, name: string): string {
  const row = db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: string } | undefined;
  if (row) {
    // Their address is now proven by the tenant, whatever they signed up with.
    db.prepare("UPDATE users SET verified = 1 WHERE id = ?").run(row.id);
    return row.id;
  }
  const id = newId("usr");
  const displayName = name.trim().slice(0, 80) || email.split("@")[0];
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, university, bio,
                        avatar_initials, verified, rating, review_count, created_at)
     VALUES (?, ?, ?, ?, 'Syracuse University', '', ?, 1, 0, 0, ?)`,
  ).run(id, email, displayName, NO_PASSWORD, initialsFor(displayName), nowIso());
  const settings = new ScreenSettings(id);
  settings.payload.university = "Syracuse University";
  settings.storeData();
  return id;
}

ssoRouter.get("/config", (_req, res) => {
  res.json({
    enabled: config.sso.devMode || !!(config.sso.tenantId && config.sso.clientId),
    devMode: config.sso.devMode,
    allowedDomains: config.sso.allowedDomains,
  });
});

ssoRouter.get(
  "/start",
  startLimiter,
  asyncHandler(async (req, res) => {
    if (config.sso.devMode) {
      // No Microsoft in development. The sign-in page asks for the address and
      // it is held to the same domain allowlist as the real thing.
      const email = String(req.query.email ?? "").trim().toLowerCase();
      try {
        assertAllowedDomain(email);
      } catch {
        failToApp(res, "domain");
        return;
      }
      completeToApp(res, findOrCreateUser(email, email.split("@")[0]));
      return;
    }

    const tx = newTransaction();
    res.setHeader("Set-Cookie", txCookie(sealTransaction(tx)));
    res.redirect(buildAuthorizeUrl(tx));
  }),
);

ssoRouter.get(
  "/callback",
  startLimiter,
  asyncHandler(async (req, res) => {
    if (config.sso.devMode) {
      failToApp(res, "failed");
      return;
    }
    // The user declining at Microsoft's prompt comes back as ?error=...
    if (typeof req.query.error === "string") {
      failToApp(res, "denied");
      return;
    }

    const tx = openTransaction(readCookie(req.headers.cookie, TX_COOKIE));
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    // state ties this callback to the browser that started the flow; without
    // it anyone could feed a victim's browser their own authorization code.
    if (!tx || !code || state !== tx.state) {
      failToApp(res, "expired");
      return;
    }

    try {
      const idToken = await exchangeCode(code, tx.verifier);
      const claims = verifyIdToken(idToken, {
        keys: await fetchJwks(),
        tenantId: config.sso.tenantId,
        clientId: config.sso.clientId,
        nonce: tx.nonce,
      });
      const email = allowedEmail(claims);
      completeToApp(res, findOrCreateUser(email, claims.name ?? ""));
    } catch (err) {
      if (err instanceof SsoError && err.message.includes("allowed domain")) {
        failToApp(res, "domain");
        return;
      }
      console.error("SSO callback failed:", err instanceof Error ? err.message : err);
      failToApp(res, "failed");
    }
  }),
);

ssoRouter.post(
  "/exchange",
  exchangeLimiter,
  asyncHandler(async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const code = requireString(body, "code", { min: 10, max: 200 });
    const userId = redeemHandoff(code);
    if (!userId) throw unauthorized("That sign-in link has expired. Try again.");
    const user = loadUserById(userId);
    if (!user) throw badRequest("Account not found");
    res.json({ token: issueToken(user.id, user.email, tokenVersionFor(user.id) ?? 0), user });
  }),
);

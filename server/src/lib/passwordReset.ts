/**
 * TM09-135: password reset links.
 *
 * "Forgot your password?" emails a link carrying a random 256-bit token. The
 * link works once, for 30 minutes, and asking again replaces it, so only the
 * newest link ever works. Only an HMAC of the token is stored: a copy of the
 * database does not hand out working links.
 *
 * The token travels in the link's #fragment, which browsers never send to a
 * server, so it stays out of request logs and Referer headers.
 *
 * Same shape as lib/verification.ts: one row per account, replaced on resend.
 */
import { createHmac, randomBytes } from "node:crypto";
import { config } from "../config.ts";
import { db } from "../db.ts";

export const RESET_TTL_MS = 30 * 60_000;
/** A second link inside this window is silently skipped, so the form cannot mail-bomb someone. */
export const RESET_COOLDOWN_MS = 60_000;

function hashToken(token: string): string {
  // Domain-separated from the verification codes, which use the same key.
  return createHmac("sha256", config.jwtSecret).update(`password-reset:${token}`).digest("hex");
}

/** Makes a fresh token for the account, replacing any earlier one, and returns it to be emailed. */
export function issueResetToken(userId: string, now: number = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare(
    `INSERT INTO password_resets (user_id, token_hash, expires_at, sent_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash,
       expires_at = excluded.expires_at, sent_at = excluded.sent_at`,
  ).run(userId, hashToken(token), new Date(now + RESET_TTL_MS).toISOString(), new Date(now).toISOString());
  return token;
}

/** True while the last link for this account is too recent to send another. */
export function resetCoolingDown(userId: string, now: number = Date.now()): boolean {
  const row = db.prepare("SELECT sent_at FROM password_resets WHERE user_id = ?").get(userId) as
    | { sent_at: string }
    | undefined;
  return !!row && Date.parse(row.sent_at) + RESET_COOLDOWN_MS > now;
}

export type ResetLookup = { kind: "ok"; userId: string } | { kind: "expired" } | { kind: "invalid" };

/** Finds the account a token belongs to, without spending it. An expired token is deleted. */
export function findResetToken(token: string, now: number = Date.now()): ResetLookup {
  const hash = hashToken(token);
  const row = db
    .prepare("SELECT user_id, expires_at FROM password_resets WHERE token_hash = ?")
    .get(hash) as { user_id: string; expires_at: string } | undefined;
  if (!row) return { kind: "invalid" };
  if (Date.parse(row.expires_at) <= now) {
    db.prepare("DELETE FROM password_resets WHERE token_hash = ?").run(hash);
    return { kind: "expired" };
  }
  return { kind: "ok", userId: row.user_id };
}

/** Spends the token. False if it was already spent, for example by a second tab. */
export function spendResetToken(token: string): boolean {
  return db.prepare("DELETE FROM password_resets WHERE token_hash = ?").run(hashToken(token)).changes === 1;
}

/** Every outstanding link for the account stops working, e.g. after a password change. */
export function cancelResetTokens(userId: string): void {
  db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(userId);
}

export function resetLink(token: string): string {
  return `${config.appUrl.replace(/\/+$/, "")}/reset-password#token=${token}`;
}

/**
 * For an account made through Microsoft sign-in (TM09-132), which has no
 * password. A reset link would quietly give it one: a second way in that
 * skips Microsoft. So the email says how this account signs in instead.
 */
export function ssoOnlyEmail(): { subject: string; text: string } {
  return {
    subject: "Signing in to SubletU",
    text:
      `Someone asked to reset the password for this SubletU account, but it doesn't have one: ` +
      `it signs in with your Syracuse Microsoft account.\n\n` +
      `To sign in, open ${config.appUrl.replace(/\/+$/, "")}/signin and choose Microsoft.\n\n` +
      `If you didn't ask for this, ignore this email.`,
  };
}

/** True for a real scrypt hash; false for an SSO-only account's placeholder. */
export function hasPassword(passwordHash: string): boolean {
  return passwordHash.startsWith("scrypt$");
}

/**
 * When each Microsoft-only account was last sent ssoOnlyEmail(). Those
 * accounts get no row in password_resets, so resetCoolingDown() never sees
 * them, and without this the form could fill their inbox from many IPs. Kept
 * in memory like the rate limiter: one process, and a restart lets at most one
 * extra email through.
 */
const ssoNoticeSentAt = new Map<string, number>();

/** True while the last ssoOnlyEmail() for this account is too recent to send another. */
export function ssoNoticeCoolingDown(userId: string, now: number = Date.now()): boolean {
  const at = ssoNoticeSentAt.get(userId);
  return at !== undefined && at + RESET_COOLDOWN_MS > now;
}

export function noteSsoNotice(userId: string, now: number = Date.now()): void {
  // Drop entries past their cooldown so the map stays small.
  for (const [id, at] of ssoNoticeSentAt) {
    if (at + RESET_COOLDOWN_MS <= now) ssoNoticeSentAt.delete(id);
  }
  ssoNoticeSentAt.set(userId, now);
}

export function resetEmail(link: string): { subject: string; text: string } {
  const minutes = RESET_TTL_MS / 60_000;
  return {
    subject: "Reset your SubletU password",
    text:
      `Someone asked to reset the password for this SubletU account.\n\n` +
      `To choose a new password, open this link within ${minutes} minutes:\n\n${link}\n\n` +
      `The link works once. If you didn't ask for this, ignore this email: your password has not changed.`,
  };
}

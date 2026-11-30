/**
 * TM09-138: six-digit email verification codes.
 *
 * A code is random, short-lived, tied to one account and rate-limited three
 * ways: a resend cooldown, a cap on wrong guesses per code, and (in the route)
 * a request limiter. Only an HMAC of the code is stored, so a leaked database
 * does not hand out working codes; and because a six-digit space is small, the
 * guess cap is what actually protects it — five tries out of a million.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { config } from "../config.ts";
import { db } from "../db.ts";

export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60_000;

/** Only school (.edu) addresses can be verified. */
export function isSchoolEmail(email: string): boolean {
  return /\.edu$/i.test(email.split("@")[1] ?? "");
}

export function generateCode(): string {
  return String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
}

function hashCode(userId: string, code: string): string {
  return createHmac("sha256", config.jwtSecret).update(`${userId}:${code}`).digest("hex");
}

type Row = { code_hash: string; expires_at: string; attempts: number; sent_at: string };

function loadRow(userId: string): Row | undefined {
  return db
    .prepare("SELECT code_hash, expires_at, attempts, sent_at FROM email_verifications WHERE user_id = ?")
    .get(userId) as Row | undefined;
}

/**
 * Makes a fresh code for the account, replacing any earlier one (so an old code
 * stops working the moment a new one is sent), and returns it to be emailed.
 */
export function issueCode(userId: string, now: number = Date.now()): string {
  const code = generateCode();
  db.prepare(
    `INSERT INTO email_verifications (user_id, code_hash, expires_at, attempts, sent_at)
     VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash,
       expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`,
  ).run(userId, hashCode(userId, code), new Date(now + CODE_TTL_MS).toISOString(), new Date(now).toISOString());
  return code;
}

/** Seconds until another code may be sent; 0 when one may be sent now. */
export function resendWaitSeconds(userId: string, now: number = Date.now()): number {
  const row = loadRow(userId);
  if (!row) return 0;
  const waitMs = Date.parse(row.sent_at) + RESEND_COOLDOWN_MS - now;
  return waitMs > 0 ? Math.ceil(waitMs / 1000) : 0;
}

export type CheckResult =
  | { kind: "ok" }
  | { kind: "wrong"; attemptsLeft: number }
  | { kind: "expired" }
  | { kind: "locked" }
  | { kind: "none" };

/** Checks a guess, spends an attempt when it is wrong, and verifies the account when it is right. */
export function checkCode(userId: string, guess: string, now: number = Date.now()): CheckResult {
  const row = loadRow(userId);
  if (!row) return { kind: "none" };

  if (Date.parse(row.expires_at) <= now) {
    db.prepare("DELETE FROM email_verifications WHERE user_id = ?").run(userId);
    return { kind: "expired" };
  }
  if (row.attempts >= MAX_ATTEMPTS) return { kind: "locked" };

  const expected = Buffer.from(row.code_hash, "hex");
  const given = Buffer.from(hashCode(userId, guess), "hex");
  if (expected.length === given.length && timingSafeEqual(expected, given)) {
    db.prepare("UPDATE users SET verified = 1 WHERE id = ?").run(userId);
    db.prepare("DELETE FROM email_verifications WHERE user_id = ?").run(userId);
    return { kind: "ok" };
  }

  const attempts = row.attempts + 1;
  db.prepare("UPDATE email_verifications SET attempts = ? WHERE user_id = ?").run(attempts, userId);
  return attempts >= MAX_ATTEMPTS ? { kind: "locked" } : { kind: "wrong", attemptsLeft: MAX_ATTEMPTS - attempts };
}

export function verificationEmail(code: string): { subject: string; text: string } {
  const minutes = CODE_TTL_MS / 60_000;
  return {
    subject: "Your SubletU verification code",
    text:
      `Your SubletU verification code is ${code}.\n\n` +
      `It expires in ${minutes} minutes. If you didn't create a SubletU account, ignore this email.`,
  };
}

/**
 * TM09-138: the logic behind the VerifyEmail screen, kept apart from the
 * component so it can be tested without a DOM.
 *
 * Rules mirror server/src/lib/verification.ts: a code is six digits, only
 * school (.edu) addresses can be verified, and a new code can be sent once a
 * minute.
 */
import { OFFLINE_MESSAGE, isUnreachable } from "../lib/apiError.ts";
import { describeWait } from "./errors.ts";
import type { ApiErrorLike } from "./errors.ts";

export const CODE_LENGTH = 6;
/** Matches RESEND_COOLDOWN_MS on the server. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** What was typed, reduced to digits and cut to length — so pasting "123 456" just works. */
export function normalizeCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
}

export function isCompleteCode(code: string): boolean {
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);
}

export function isSchoolEmail(email: string): boolean {
  return /\.edu$/i.test(email.split("@")[1] ?? "");
}

/** Whole seconds until `readyAt`, never negative. */
export function secondsLeft(readyAt: number, now: number): number {
  return Math.max(0, Math.ceil((readyAt - now) / 1000));
}

/** Label for the resend button while the cooldown runs. */
export function resendLabel(seconds: number): string {
  return seconds > 0 ? `Send a new code in ${seconds}s` : "Send a new code";
}

export type VerifyOutcome = {
  message: string;
  /** What the screen should do about it. */
  kind: "wrong" | "reset" | "wait" | "offline" | "unverifiable" | "other";
  /** For `wait`: how long until another code may be requested. */
  retryAfterSeconds?: number;
};

/**
 * Turns a failed verify or resend call into a message and a next step. `reset`
 * means the current code is no good for any further guess (expired, locked, or
 * never sent), so the screen should clear the input and point at "send a new code".
 */
export function mapVerifyError(err: unknown): VerifyOutcome {
  if (isUnreachable(err)) return { message: OFFLINE_MESSAGE, kind: "offline" };
  if (typeof err !== "object" || err === null) {
    return { message: "Something went wrong. Try again.", kind: "other" };
  }

  const e = err as ApiErrorLike;
  const code = e.details?.code;

  if (e.status === 429) {
    const raw = e.details?.retryAfterSeconds;
    const seconds = typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
    return { message: describeWait(seconds), kind: "wait", retryAfterSeconds: seconds };
  }
  if (code === "code_wrong") return { message: e.message, kind: "wrong" };
  if (code === "code_expired" || code === "code_locked" || code === "code_none") {
    return { message: e.message, kind: "reset" };
  }
  if (e.status === 400 && /\.edu/i.test(e.message)) {
    return { message: e.message, kind: "unverifiable" };
  }
  return { message: e.message || "Something went wrong. Try again.", kind: "other" };
}

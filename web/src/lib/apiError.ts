/**
 * TM09-144: one place that turns a failed API call into a sentence worth
 * reading. Every screen used to repeat `err instanceof ApiError ? err.message
 * : "<generic>"`, so a dead server read as "Something went wrong" on some
 * screens and as a useful message on others.
 *
 * Duck-typed on purpose (like auth/errors.ts): client.ts touches
 * `localStorage` at import time, which does not exist under `node --test`.
 */

export const OFFLINE_MESSAGE = "Can't reach the server. Check your connection and try again.";

/**
 * Statuses a proxy or gateway answers with when nothing is listening behind
 * it — the Vite dev proxy during development, a load balancer in production.
 * To the person using the app these mean the same thing as no reply at all.
 */
const GATEWAY_STATUSES = new Set([502, 503, 504]);

type ErrorLike = { status?: unknown; message?: unknown };

/** True when the request never reached a working API. */
export function isUnreachable(err: unknown): boolean {
  // A raw `fetch` that rejects throws a TypeError; the client wraps it as status 0.
  if (err instanceof TypeError) return true;
  if (typeof err !== "object" || err === null) return false;
  const { status } = err as ErrorLike;
  return status === 0 || (typeof status === "number" && GATEWAY_STATUSES.has(status));
}

/**
 * The message to show for a failed call. A server that can't be reached always
 * gets the same, specific wording; any other API error keeps the message the
 * server wrote; anything else falls back to `fallback`.
 */
export function describeApiError(err: unknown, fallback: string): string {
  if (isUnreachable(err)) return OFFLINE_MESSAGE;
  if (typeof err === "object" && err !== null) {
    const { status, message } = err as ErrorLike;
    if (typeof status === "number" && typeof message === "string" && message.trim()) return message;
  }
  return fallback;
}

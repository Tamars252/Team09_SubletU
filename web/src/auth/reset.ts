/**
 * TM09-135: reading a password-reset link, kept free of React so it can be
 * tested under `node --test`.
 *
 * The emailed link is /reset-password#token=…. The token sits in the
 * fragment, which the browser never sends to a server.
 */

/** The token from a reset link's fragment, or null if it is missing or malformed. */
export function readResetToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : null;
}

/** Which dead-link case an API failure is, if it is one. Duck-typed like auth/errors.ts. */
export function deadLinkReason(err: unknown): "expired" | "invalid" | null {
  const code = (err as { details?: { code?: unknown } } | null)?.details?.code;
  if (code === "reset_expired") return "expired";
  if (code === "reset_invalid") return "invalid";
  return null;
}

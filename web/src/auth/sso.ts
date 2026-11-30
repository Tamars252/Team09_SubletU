/** TM09-132: copy for the error codes /api/auth/sso/callback redirects back with. */

export const SSO_COMPLETE_PATH = "/sso/complete";

const MESSAGES: Record<string, string> = {
  domain: "Only Syracuse University accounts can sign in this way. Use your @syr.edu address.",
  denied: "Microsoft sign-in was cancelled.",
  expired: "That sign-in took too long or was interrupted. Please try again.",
  failed: "We couldn't sign you in with Microsoft. Please try again.",
};

/** Message for an `sso_error` query value, or undefined when there is none. */
export function ssoErrorMessage(code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  // Unknown codes get the generic line rather than being echoed back: the
  // value comes from the URL, so it is untrusted text.
  return MESSAGES[code] ?? MESSAGES.failed;
}

/** The server-side start URL. In dev mode it carries the typed address. */
export function ssoStartUrl(devEmail?: string): string {
  return devEmail === undefined
    ? "/api/auth/sso/start"
    : `/api/auth/sso/start?email=${encodeURIComponent(devEmail.trim())}`;
}

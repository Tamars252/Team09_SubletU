import crypto from "node:crypto";
import { config } from "../config.ts";

/**
 * Microsoft sign-in (TM09-132): OpenID Connect authorization-code flow with
 * PKCE, written against `node:crypto` and `fetch` so the server keeps its
 * two-dependency footprint (ADR-002).
 *
 * Everything that decides whether to trust a Microsoft response lives here as
 * plain functions of their inputs, so the tests can drive them with a key pair
 * of their own instead of a live tenant.
 */

/* ------------------------------------------------------------- transaction */

/** What the browser carries between /start and /callback, signed not stored. */
export type SsoTransaction = {
  state: string;
  nonce: string;
  verifier: string;
  /** Epoch seconds. */
  exp: number;
};

export const TX_COOKIE = "subletu_sso";
const TX_TTL_SECONDS = 600;

const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");
const random = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");

function macFor(data: string): string {
  // A distinct key from the session-signing one, so a cookie can never be
  // replayed as a token or the other way round.
  return crypto
    .createHmac("sha256", `${config.jwtSecret}:sso-tx`)
    .update(data)
    .digest("base64url");
}

export function newTransaction(now = Date.now()): SsoTransaction {
  return {
    state: random(24),
    nonce: random(24),
    verifier: random(48),
    exp: Math.floor(now / 1000) + TX_TTL_SECONDS,
  };
}

export function pkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

export function sealTransaction(tx: SsoTransaction): string {
  const body = b64url(JSON.stringify(tx));
  return `${body}.${macFor(body)}`;
}

/** The transaction in a cookie value, or null if forged, malformed or expired. */
export function openTransaction(value: string | undefined, now = Date.now()): SsoTransaction | null {
  if (!value) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const expected = Buffer.from(macFor(body));
  const actual = Buffer.from(mac);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const tx = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SsoTransaction;
    if (typeof tx.exp !== "number" || tx.exp < Math.floor(now / 1000)) return null;
    if (!tx.state || !tx.nonce || !tx.verifier) return null;
    return tx;
  } catch {
    return null;
  }
}

/** Reads one cookie without a dependency; Express has no built-in parser. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export function txCookie(value: string, maxAgeSeconds = TX_TTL_SECONDS): string {
  // Lax, not Strict: the callback is a cross-site top-level redirect from
  // Microsoft, and Strict would drop the cookie on exactly that request.
  return [
    `${TX_COOKIE}=${value}`,
    "Path=/api/auth/sso",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    config.isProd ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/* --------------------------------------------------------------- endpoints */

const authority = () => `https://login.microsoftonline.com/${config.sso.tenantId}`;

export function buildAuthorizeUrl(tx: SsoTransaction): string {
  const url = new URL(`${authority()}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: config.sso.clientId,
    response_type: "code",
    redirect_uri: config.sso.redirectUri,
    response_mode: "query",
    scope: "openid profile email",
    state: tx.state,
    nonce: tx.nonce,
    code_challenge: pkceChallenge(tx.verifier),
    code_challenge_method: "S256",
    // Always show the account picker: someone with a personal and a Syracuse
    // account signed in would otherwise be sent straight through as the wrong one.
    prompt: "select_account",
  }).toString();
  return url.toString();
}

export async function exchangeCode(code: string, verifier: string): Promise<string> {
  const res = await fetch(`${authority()}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.sso.clientId,
      client_secret: config.sso.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: config.sso.redirectUri,
      code_verifier: verifier,
      scope: "openid profile email",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string };
  if (!res.ok || !body.id_token) throw new Error(`Token exchange failed (${res.status})`);
  return body.id_token;
}

type Jwk = crypto.JsonWebKey & { kid?: string };
let jwksCache: { keys: Jwk[]; fetchedAt: number } | null = null;

export async function fetchJwks(now = Date.now()): Promise<Jwk[]> {
  if (jwksCache && now - jwksCache.fetchedAt < 3_600_000) return jwksCache.keys;
  const res = await fetch(`${authority()}/discovery/v2.0/keys`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Could not fetch signing keys (${res.status})`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  jwksCache = { keys, fetchedAt: now };
  return keys;
}

/* ---------------------------------------------------------------- id token */

export type IdClaims = {
  iss: string;
  aud: string;
  tid?: string;
  exp: number;
  nonce?: string;
  name?: string;
  email?: string;
  preferred_username?: string;
};

export class SsoError extends Error {}

export type VerifyOptions = {
  keys: Jwk[];
  tenantId: string;
  clientId: string;
  nonce: string;
  now?: number;
};

/**
 * Checks an ID token the way the OIDC spec requires: signature against the
 * tenant's published keys (RS256 only — never whatever `alg` the token claims,
 * which is how "alg: none" forgeries work), then issuer, audience, tenant,
 * expiry and the nonce this browser started with.
 */
export function verifyIdToken(token: string, opts: VerifyOptions): IdClaims {
  const parts = token.split(".");
  if (parts.length !== 3) throw new SsoError("Malformed ID token");
  const [h, p, s] = parts;

  let header: { alg?: string; kid?: string };
  let claims: IdClaims;
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  } catch {
    throw new SsoError("Malformed ID token");
  }

  if (header.alg !== "RS256") throw new SsoError("Unsupported signing algorithm");
  const jwk = opts.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new SsoError("Unknown signing key");

  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"));
  if (!ok) throw new SsoError("Bad ID token signature");

  const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
  if (typeof claims.exp !== "number" || claims.exp + 60 < nowSec) throw new SsoError("ID token expired");
  if (claims.iss !== `https://login.microsoftonline.com/${opts.tenantId}/v2.0`) {
    throw new SsoError("Wrong issuer");
  }
  if (claims.tid !== opts.tenantId) throw new SsoError("Wrong tenant");
  if (claims.aud !== opts.clientId) throw new SsoError("Wrong audience");
  if (!claims.nonce || claims.nonce !== opts.nonce) throw new SsoError("Nonce mismatch");
  return claims;
}

/** The sign-in address, lower-cased, if it is on an allowed domain. */
export function allowedEmail(claims: Pick<IdClaims, "email" | "preferred_username">): string {
  const email = (claims.email ?? claims.preferred_username ?? "").trim().toLowerCase();
  return assertAllowedDomain(email);
}

export function assertAllowedDomain(email: string, allowed = config.sso.allowedDomains): string {
  const at = email.lastIndexOf("@");
  const domain = at === -1 ? "" : email.slice(at + 1);
  if (!domain || !allowed.includes(domain)) {
    throw new SsoError("That account is not on an allowed domain");
  }
  return email;
}

/* ----------------------------------------------------------------- handoff */

/**
 * After /callback the browser is redirected to the web app. Putting the session
 * token in that URL would leave it in history and logs, so the redirect carries
 * a short-lived one-time code instead, which the page trades for the token with
 * a POST. Held in memory like the rate limiter: one process, one SQLite file.
 */
const HANDOFF_TTL_MS = 60_000;
const handoffs = new Map<string, { userId: string; expires: number }>();

export function createHandoff(userId: string, now = Date.now()): string {
  for (const [code, h] of handoffs) if (h.expires <= now) handoffs.delete(code);
  const code = random(32);
  handoffs.set(code, { userId, expires: now + HANDOFF_TTL_MS });
  return code;
}

/** Single use: a second redeem of the same code returns null. */
export function redeemHandoff(code: string, now = Date.now()): string | null {
  const h = handoffs.get(code);
  handoffs.delete(code);
  return h && h.expires > now ? h.userId : null;
}

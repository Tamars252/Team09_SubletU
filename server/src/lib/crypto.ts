import crypto from "node:crypto";
import { config } from "../config.ts";

/* ------------------------------------------------------------------ ids */

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(9).toString("base64url")}`;
}

/* -------------------------------------------------------------- password */

const SCRYPT_KEYLEN = 64;

/**
 * Passwords are NFC-normalised before hashing (TM09-135, NIST SP 800-63B-4),
 * so "café" typed as one character or as "e" plus an accent is the same
 * password. For plain ASCII, which is nearly every existing password, NFC
 * changes nothing.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password.normalize("NFC"), salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, keyB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const salt = Buffer.from(saltB64, "base64url");
  const expected = Buffer.from(keyB64, "base64url");
  const matches = (candidate: string) =>
    crypto.timingSafeEqual(expected, crypto.scryptSync(candidate, salt, expected.length));
  const normalized = password.normalize("NFC");
  if (matches(normalized)) return true;
  // A hash written before normalisation was made from the password exactly as
  // typed. Only differs for non-ASCII input in decomposed form.
  return normalized !== password && matches(password);
}

/* ------------------------------------------------------------------- jwt */

export type JwtPayload = {
  sub: string;
  email: string;
  /** users.token_version when the token was issued. See issueToken(). */
  tv: number;
  iat: number;
  exp: number;
};

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string): string {
  return crypto.createHmac("sha256", config.jwtSecret).update(data).digest("base64url");
}

/**
 * Tokens live for 30 days by default, so there has to be a way to end a
 * session early. `tv` carries the account's token_version; bumping that column
 * invalidates every token issued before the bump (see the password change
 * route), without a server-side session table.
 */
export function issueToken(userId: string, email: string, tokenVersion: number): string {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + config.jwtTtlHours * 3600;
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ sub: userId, email, tv: tokenVersion, iat, exp }));
  return `${header}.${body}.${sign(`${header}.${body}`)}`;
}

export function verifyToken(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = sign(`${header}.${body}`);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as JwtPayload;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (typeof payload.tv !== "number") return null;
    return payload;
  } catch {
    return null;
  }
}

/* ------------------------------------------------- ScreenSettings at rest */

const settingsKey = crypto.createHash("sha256").update(config.settingsSecret).digest();

/** The GCM nonce length NIST recommends, and the only one we ever write. */
const IV_BYTES = 12;
/** The full GCM tag. Anything shorter is a weaker check, so it is refused. */
const TAG_BYTES = 16;

/**
 * Backs ScreenSettings.EncryptData() from the class diagram.
 *
 * Output is `iv.tag.ciphertext`, each part base64url: a fresh random 12-byte
 * IV, the 16-byte GCM authentication tag, then the encrypted JSON.
 */
export function encryptJson(value: unknown): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", settingsKey, iv, {
    authTagLength: TAG_BYTES,
  });
  const enc = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

/**
 * Backs ScreenSettings.DecryptData(). Returns null on tamper or key rotation.
 *
 * The tag length is fixed on purpose. Without `authTagLength`, Node accepts a
 * tag as short as 4 bytes and compares only that many, so a blob with its tag
 * cut down still decrypted, and the odds of forging one fell from 1 in 2^128
 * to 1 in 2^32.
 */
export function decryptJson<T>(blob: string | null): T | null {
  if (!blob) return null;
  const parts = blob.split(".");
  if (parts.length !== 3) return null;
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", settingsKey, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return JSON.parse(dec.toString("utf8")) as T;
  } catch {
    return null;
  }
}

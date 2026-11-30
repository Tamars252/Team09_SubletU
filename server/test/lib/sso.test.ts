/**
 * TM09-132: the parts of Microsoft sign-in that decide whether to trust a
 * response. Driven with a throwaway RSA key pair in place of Microsoft's.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  SsoError,
  assertAllowedDomain,
  createHandoff,
  newTransaction,
  openTransaction,
  pkceChallenge,
  readCookie,
  redeemHandoff,
  sealTransaction,
  verifyIdToken,
} from "../../src/lib/sso.ts";

const TENANT = "tenant-guid";
const CLIENT = "client-guid";
const NONCE = "n-123";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };

function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, key = privateKey) {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: "k1", ...header })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      aud: CLIENT,
      tid: TENANT,
      exp: Math.floor(Date.now() / 1000) + 600,
      nonce: NONCE,
      email: "a@syr.edu",
      ...claims,
    }),
  ).toString("base64url");
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${h}.${p}`), key).toString("base64url");
  return `${h}.${p}.${sig}`;
}

const opts = { keys: [jwk], tenantId: TENANT, clientId: CLIENT, nonce: NONCE };

describe("verifyIdToken", () => {
  it("accepts a well-formed token", () => {
    assert.equal(verifyIdToken(token(), opts).email, "a@syr.edu");
  });

  for (const [name, t] of [
    ["wrong audience", token({ aud: "other" })],
    ["wrong issuer", token({ iss: "https://evil.example/v2.0" })],
    ["wrong tenant", token({ tid: "other" })],
    ["wrong nonce", token({ nonce: "x" })],
    ["missing nonce", token({ nonce: undefined })],
    ["expired", token({ exp: Math.floor(Date.now() / 1000) - 3600 })],
    ["unknown key id", token({}, { kid: "nope" })],
    ["alg none", token({}, { alg: "none" })],
    ["alg HS256", token({}, { alg: "HS256" })],
    ["signed by another key", token({}, {}, crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey)],
  ] as const) {
    it(`rejects ${name}`, () => {
      assert.throws(() => verifyIdToken(t, opts), SsoError);
    });
  }

  it("rejects a tampered payload", () => {
    const [h, , s] = token().split(".");
    const forged = Buffer.from(JSON.stringify({ aud: CLIENT, iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, tid: TENANT, nonce: NONCE, exp: 9999999999, email: "boss@syr.edu" })).toString("base64url");
    assert.throws(() => verifyIdToken(`${h}.${forged}.${s}`, opts), SsoError);
  });
});

describe("domain allowlist", () => {
  it("accepts an allowed domain and lower-cases nothing it was not given", () => {
    assert.equal(assertAllowedDomain("a@syr.edu", ["syr.edu"]), "a@syr.edu");
  });
  it("rejects other domains, look-alikes and no domain", () => {
    for (const e of ["a@gmail.com", "a@syr.edu.evil.com", "a@notsyr.edu", "nodomain", ""]) {
      assert.throws(() => assertAllowedDomain(e, ["syr.edu"]), SsoError, e);
    }
  });
});

describe("transaction cookie", () => {
  it("round-trips", () => {
    const tx = newTransaction();
    assert.deepEqual(openTransaction(sealTransaction(tx)), tx);
  });
  it("rejects tampering, junk and expiry", () => {
    const tx = newTransaction();
    const sealed = sealTransaction(tx);
    const [body, mac] = sealed.split(".");
    const forged = Buffer.from(JSON.stringify({ ...tx, state: "evil" })).toString("base64url");
    assert.equal(openTransaction(`${forged}.${mac}`), null);
    assert.equal(openTransaction(`${body}.bad`), null);
    assert.equal(openTransaction("junk"), null);
    assert.equal(openTransaction(undefined), null);
    assert.equal(openTransaction(sealed, Date.now() + 3_600_000), null);
  });
  it("derives the S256 challenge", () => {
    // RFC 7636 appendix B
    assert.equal(
      pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
  it("reads a named cookie", () => {
    assert.equal(readCookie("a=1; subletu_sso=xyz; b=2", "subletu_sso"), "xyz");
    assert.equal(readCookie(undefined, "x"), undefined);
  });
});

describe("handoff code", () => {
  it("redeems once", () => {
    const code = createHandoff("usr_1");
    assert.equal(redeemHandoff(code), "usr_1");
    assert.equal(redeemHandoff(code), null);
  });
  it("expires", () => {
    const code = createHandoff("usr_1", 1000);
    assert.equal(redeemHandoff(code, 1000 + 61_000), null);
  });
});

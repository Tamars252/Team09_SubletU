/**
 * TM09-135: NIST-aligned password policy and password reset, over HTTP.
 *
 *   AC1. A length-based policy with no composition rules, applied wherever a
 *        password is chosen (register, change, reset) and nowhere else.
 *   AC2. Reset by an emailed link that expires.
 *
 * The policy's own rules are tested in test/lib/passwordPolicy.test.ts; this
 * file checks the routes apply it. Accounts are written straight to the
 * database with a real hash, except where registration is the subject: the
 * signup limiter allows five a test file, and this file uses exactly five.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { api, startTestServer } from "../helpers/http.ts";
import type { TestServer } from "../helpers/http.ts";
import { db, nowIso } from "../../src/db.ts";
import { hashPassword, issueToken, newId } from "../../src/lib/crypto.ts";
import { setMailTransport } from "../../src/lib/mailer.ts";
import type { Mail } from "../../src/lib/mailer.ts";
import { RESET_TTL_MS, findResetToken, issueResetToken } from "../../src/lib/passwordReset.ts";

let server: TestServer;
let sent: Mail[] = [];

before(async () => {
  server = await startTestServer();
  setMailTransport(async (mail) => {
    sent.push(mail);
  });
});

after(async () => {
  setMailTransport(null);
  await server.close();
});

beforeEach(() => {
  sent = [];
});

const GOOD = "violet harbor ninety two";
const BETTER = "four old maps under the bed";

let counter = 0;
const nextEmail = () => `pw-test-${(counter += 1)}-${Date.now()}@syr.edu`;

type Account = { id: string; email: string; token: string };

function account(password = GOOD, name = "Maya Okafor"): Account {
  const id = newId("usr");
  const email = nextEmail();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, avatar_initials, verified, created_at)
     VALUES (?, ?, ?, ?, 'MO', 1, ?)`,
  ).run(id, email, name, hashPassword(password), nowIso());
  return { id, email, token: issueToken(id, email, 0) };
}

const login = (email: string, password: string) =>
  api(server, "POST", "/api/auth/login", { body: { email, password } });
const me = (token: string) => api(server, "GET", "/api/auth/me", { token });
const register = (email: string, password: string, name = "Jordan Lee") =>
  api(server, "POST", "/api/auth/register", { body: { email, password, name } });
const forgot = (email: string) => api(server, "POST", "/api/auth/password/forgot", { body: { email } });
const reset = (token: string, newPassword: string) =>
  api(server, "POST", "/api/auth/password/reset", { body: { token, newPassword } });

/** Lets an un-awaited sendMail() reach the capture transport. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The token in the last reset link emailed. */
function lastToken(): string {
  const match = /\/reset-password#token=([A-Za-z0-9_-]+)/.exec(sent.at(-1)?.text ?? "");
  assert.ok(match, "a reset link was emailed");
  return match[1];
}

/* ------------------------------------------------- AC1: where the policy applies */

describe("AC1: the policy at registration, change and sign-in", () => {
  it("refuses a 14-character password at registration, saying how to fix it", async () => {
    const res = await register(nextEmail(), "tangerine kaya");
    assert.equal(res.status, 400);
    assert.match(res.body.error as string, /at least 15 characters/);
    assert.deepEqual(res.body.details, { field: "password", code: "password_too_short" });
  });

  it("refuses common and personal passwords at registration", async () => {
    const common = await register(nextEmail(), "Password123456789");
    assert.equal((common.body.details as { code: string }).code, "password_common");

    const personal = await register(nextEmail(), "JordanLee12345678", "Jordan Lee");
    assert.equal((personal.body.details as { code: string }).code, "password_personal");
  });

  it("accepts a long lower-case passphrase: no capitals, digits or symbols needed", async () => {
    const res = await register(nextEmail(), "tangerine kayak moonlight");
    assert.equal(res.status, 201);
  });

  it("applies the policy to a password change, with the reason on the newPassword field", async () => {
    const user = account();
    const res = await api(server, "POST", "/api/auth/password", {
      token: user.token,
      body: { currentPassword: GOOD, newPassword: "qwertyuiopasdfgh" },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details, { field: "newPassword", code: "password_common" });
    assert.equal((await login(user.email, GOOD)).status, 200, "the old password still works");
  });

  it("never applies the policy at sign-in, so accounts made under the old 8-character rule still work", async () => {
    const legacy = account("sublet123");
    assert.equal((await login(legacy.email, "sublet123")).status, 200);
  });

  it("treats a password typed with a composed or a decomposed accent as the same password", async () => {
    const email = nextEmail();
    const composed = "café on castle street";
    const decomposed = "café on castle street";
    assert.equal((await register(email, composed)).status, 201);
    assert.equal((await login(email, decomposed)).status, 200);
  });

  it("still accepts a hash written before passwords were normalised", async () => {
    // How hashPassword() worked before TM09-135: the raw string, as typed.
    const decomposed = "café au lait on fridays";
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(decomposed, salt, 64);
    const user = account();
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
      `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`,
      user.id,
    );
    assert.equal((await login(user.email, decomposed)).status, 200);
  });
});

/* ------------------------------------------------------ AC2: the reset link */

describe("AC2: asking for a reset", () => {
  it("answers the same whether or not the address has an account, and only emails a real one", async () => {
    const user = account();

    const known = await forgot(user.email);
    const unknown = await forgot(`nobody-${Date.now()}@syr.edu`);
    await settle();

    assert.equal(known.status, 200);
    assert.deepEqual(known, unknown, "nothing tells an attacker which addresses exist");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, user.email);
  });

  it("emails a link to the web app that says when it expires", async () => {
    const user = account();
    await forgot(user.email.toUpperCase());
    await settle();

    const mail = sent[0];
    assert.equal(mail.subject, "Reset your SubletU password");
    assert.match(mail.text, /http:\/\/localhost:5173\/reset-password#token=[A-Za-z0-9_-]{43}/);
    assert.match(mail.text, /within 30 minutes/);
    assert.match(mail.text, /If you didn't ask for this, ignore this email/);
  });

  it("stores only a hash of the token", async () => {
    const user = account();
    await forgot(user.email);
    await settle();
    const token = lastToken();

    const row = db.prepare("SELECT token_hash FROM password_resets WHERE user_id = ?").get(user.id) as {
      token_hash: string;
    };
    assert.notEqual(row.token_hash, token);
    assert.ok(!row.token_hash.includes(token));
  });

  it("sends at most one email a minute per account, without saying so", async () => {
    const user = account();
    const first = await forgot(user.email);
    const second = await forgot(user.email);
    await settle();

    assert.deepEqual(first, second);
    assert.equal(sent.length, 1);
  });

  it("sends an account that signs in with Microsoft no link, only how it signs in", async () => {
    const user = account();
    // What routes/sso.ts stores for an account made through Microsoft sign-in.
    db.prepare("UPDATE users SET password_hash = 'sso$none' WHERE id = ?").run(user.id);
    const control = await forgot(`nobody-${Date.now()}@syr.edu`);

    const res = await forgot(user.email);
    await settle();

    assert.deepEqual(res, control, "the answer still says nothing about the account");
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /signs in with your Syracuse Microsoft account/);
    assert.doesNotMatch(sent[0].text, /reset-password#token=/);
    const rows = db.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?").get(user.id) as { n: number };
    assert.equal(rows.n, 0, "no token was issued");
  });

  it("sends an account that signs in with Microsoft at most one email a minute too", async () => {
    // No token row is written for these accounts, so the cooldown cannot
    // come from password_resets the way it does for everyone else.
    const user = account();
    db.prepare("UPDATE users SET password_hash = 'sso$none' WHERE id = ?").run(user.id);

    const first = await forgot(user.email);
    const second = await forgot(user.email);
    await settle();

    assert.deepEqual(first, second);
    assert.equal(sent.length, 1);
  });

  it("limits how often one address can be asked for", async () => {
    const user = account();
    for (let i = 0; i < 5; i += 1) assert.equal((await forgot(user.email)).status, 200);
    assert.equal((await forgot(user.email)).status, 429);
  });
});

describe("AC2: using the link", () => {
  async function linkFor(user: Account): Promise<string> {
    await forgot(user.email);
    await settle();
    return lastToken();
  }

  it("sets the new password, signs out every other session, and signs this one in", async () => {
    const user = account();
    const otherDevice = (await login(user.email, GOOD)).body.token as string;
    const token = await linkFor(user);

    const res = await reset(token, BETTER);

    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await me(res.body.token as string)).status, 200, "the response signs the person in");
    assert.equal((await me(otherDevice)).status, 401, "old sessions are signed out");
    assert.equal((await login(user.email, BETTER)).status, 200);
    assert.equal((await login(user.email, GOOD)).status, 401, "the old password is gone");
  });

  it("works once", async () => {
    const user = account();
    const token = await linkFor(user);
    assert.equal((await reset(token, BETTER)).status, 200);

    const again = await reset(token, "another fine passphrase");
    assert.equal(again.status, 400);
    assert.equal((again.body.details as { code: string }).code, "reset_invalid");
  });

  it("expires after 30 minutes", async () => {
    assert.equal(RESET_TTL_MS, 30 * 60_000);
    const user = account();
    const issuedAt = Date.now();
    const token = issueResetToken(user.id, issuedAt);

    assert.equal(findResetToken(token, issuedAt + RESET_TTL_MS - 1).kind, "ok", "valid until the end");
    assert.equal(findResetToken(token, issuedAt + RESET_TTL_MS).kind, "expired", "not a moment after");
  });

  it("refuses an expired link over HTTP, and forgets it", async () => {
    const user = account();
    const token = await linkFor(user);
    db.prepare("UPDATE password_resets SET expires_at = ? WHERE user_id = ?").run(
      new Date(Date.now() - 1000).toISOString(),
      user.id,
    );

    const res = await reset(token, BETTER);

    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details, { code: "reset_expired" });
    assert.match(res.body.error as string, /expired/);
    assert.equal(
      (db.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?").get(user.id) as { n: number }).n,
      0,
    );
    assert.equal((await login(user.email, GOOD)).status, 200, "the password did not change");
  });

  it("stops the old link working once a new one is sent", async () => {
    const user = account();
    const first = await linkFor(user);
    // Past the one-a-minute cooldown.
    db.prepare("UPDATE password_resets SET sent_at = ? WHERE user_id = ?").run(
      new Date(Date.now() - 2 * 60_000).toISOString(),
      user.id,
    );
    const second = await linkFor(user);
    assert.notEqual(first, second);

    assert.equal((await reset(first, BETTER)).status, 400);
    assert.equal((await reset(second, BETTER)).status, 200);
  });

  it("checks the new password against the policy without spending the link", async () => {
    const user = account();
    const token = await linkFor(user);

    const refused = await reset(token, "MayaOkafor123456");
    assert.equal(refused.status, 400);
    assert.deepEqual(refused.body.details, { field: "newPassword", code: "password_personal" });

    assert.equal((await reset(token, BETTER)).status, 200, "the same link still works");
  });

  it("is cancelled by a password change", async () => {
    const user = account();
    const token = await linkFor(user);
    await api(server, "POST", "/api/auth/password", {
      token: user.token,
      body: { currentPassword: GOOD, newPassword: BETTER },
    });

    assert.equal((await reset(token, "another fine passphrase")).status, 400);
    assert.equal((await login(user.email, BETTER)).status, 200);
  });

  it("refuses a token it never issued", async () => {
    const res = await reset(crypto.randomBytes(32).toString("base64url"), BETTER);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.details, { code: "reset_invalid" });
    assert.equal((await reset("too-short", BETTER)).status, 400);
  });
});

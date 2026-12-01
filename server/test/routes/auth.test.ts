/**
 * TM09-120 AC2: the auth routes over HTTP, against a throwaway database.
 *
 * Registration and email verification have their own file
 * (emailVerification.test.ts). This one covers signing in, the session token
 * every other route relies on, editing your profile and changing your
 * password.
 *
 * Accounts are written straight to the database with a real password hash.
 * Registering each one through the API would trip the signup limiter (five
 * an hour per IP), so only the registration tests at the end go through
 * POST /register. Each account has its own email: the login limiter is keyed
 * on IP + email, and every test in this file shares one IP.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { api, startTestServer } from "../helpers/http.ts";
import type { TestServer } from "../helpers/http.ts";
import { db, nowIso } from "../../src/db.ts";
import { hashPassword, issueToken, newId } from "../../src/lib/crypto.ts";
import { initialsFor } from "../../src/lib/text.ts";

let server: TestServer;

before(async () => {
  server = await startTestServer();
});

after(async () => {
  await server.close();
});

let counter = 0;
const PASSWORD = "correct horse battery";

type Account = { id: string; email: string; token: string };

function nextEmail(): string {
  counter += 1;
  return `auth-test-${counter}-${Date.now()}@example.com`;
}

/** A fresh account whose password is PASSWORD, with a token for it. */
async function register(name = "Maya Okafor"): Promise<Account> {
  const id = newId("usr");
  const email = nextEmail();
  const initials = initialsFor(name);
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, university, bio, avatar_initials,
                        verified, rating, review_count, created_at)
     VALUES (?, ?, ?, ?, 'Syracuse University', 'Grad student.', ?, 0, 0, 0, ?)`,
  ).run(id, email, name, hashPassword(PASSWORD), initials, nowIso());
  return { id, email, token: issueToken(id, email, 0) };
}

function login(email: string, password: string) {
  return api(server, "POST", "/api/auth/login", { body: { email, password } });
}

function me(token?: string) {
  return api(server, "GET", "/api/auth/me", { token });
}

/** A token signed with the test secret, so only the claims are wrong. */
function forge(claims: Record<string, unknown>): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  const sig = crypto.createHmac("sha256", "test-jwt-secret").update(head).digest("base64url");
  return `${head}.${sig}`;
}

const now = () => Math.floor(Date.now() / 1000);

/** No password hash, token version or other internals in a user object. */
function assertPublic(user: Record<string, unknown>) {
  for (const key of Object.keys(user)) {
    assert.doesNotMatch(key, /password|hash|token|tv$/i, `user.${key} must not be sent`);
  }
}

/* ------------------------------------------------------------------ login */

describe("POST /api/auth/login", () => {
  it("returns a token that signs you in, and the public user", async () => {
    const account = await register();

    const res = await login(account.email, PASSWORD);

    assert.equal(res.status, 200);
    const user = res.body.user as Record<string, unknown>;
    assert.equal(user.id, account.id);
    assertPublic(user);
    const session = await me(res.body.token as string);
    assert.equal(session.status, 200);
    assert.equal((session.body.user as { id: string }).id, account.id);
  });

  it("ignores the case of the email and spaces around it", async () => {
    const account = await register();
    const res = await login(`  ${account.email.toUpperCase()}  `, PASSWORD);
    assert.equal(res.status, 200);
  });

  it("gives a wrong password and an unknown email the same answer", async () => {
    const account = await register();

    const wrongPassword = await login(account.email, "not the password");
    const unknownEmail = await login(`nobody-${Date.now()}@example.com`, PASSWORD);

    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(wrongPassword, unknownEmail, "nothing tells an attacker which emails exist");
  });

  it("rejects a missing email or password before checking anything", async () => {
    assert.equal((await login("", PASSWORD)).status, 400);
    const noPassword = await api(server, "POST", "/api/auth/login", {
      body: { email: "someone@example.com" },
    });
    assert.equal(noPassword.status, 400);
  });

  it("throttles repeated attempts on one account, without locking out others", async () => {
    const target = await register();
    const bystander = await register();

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      assert.equal((await login(target.email, "guess")).status, 401, `attempt ${attempt}`);
    }
    assert.equal((await login(target.email, "guess")).status, 429, "the 11th is refused");
    assert.equal((await login(target.email, PASSWORD)).status, 429, "even the right password");

    assert.equal((await login(bystander.email, PASSWORD)).status, 200, "other accounts are fine");
  });
});

/* ---------------------------------------------------------------- session */

describe("the session token (GET /api/auth/me)", () => {
  it("requires a token", async () => {
    assert.equal((await me()).status, 401);
  });

  it("rejects a token that is not a token", async () => {
    for (const token of ["garbage", "a.b.c", "a.b"]) {
      assert.equal((await me(token)).status, 401, token);
    }
  });

  it("rejects a token whose claims were edited after signing", async () => {
    const victim = await register("Victim");
    const attacker = await register("Attacker");
    const [head, , sig] = attacker.token.split(".");
    const claims = { sub: victim.id, email: victim.email, tv: 0, iat: now(), exp: now() + 3600 };
    const edited = `${head}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${sig}`;

    assert.equal((await me(edited)).status, 401);
  });

  it("rejects an expired token, even one signed with the right secret", async () => {
    const account = await register();
    const expired = forge({ sub: account.id, email: account.email, tv: 0, iat: now() - 7200, exp: now() - 1 });
    const fresh = forge({ sub: account.id, email: account.email, tv: 0, iat: now(), exp: now() + 60 });

    assert.equal((await me(expired)).status, 401);
    assert.equal((await me(fresh)).status, 200, "the same claims, unexpired, are accepted");
  });

  it("rejects a token for an account that no longer exists", async () => {
    const account = await register();
    db.prepare("DELETE FROM users WHERE id = ?").run(account.id);
    assert.equal((await me(account.token)).status, 401);
  });

  it("treats a bad token on a public route as signed out, not as an error", async () => {
    const res = await api(server, "GET", "/api/listings?limit=1", { token: "garbage" });
    assert.equal(res.status, 200);
  });

  it("returns the signed-in user without internals", async () => {
    const account = await register();
    const res = await me(account.token);
    const user = res.body.user as Record<string, unknown>;
    assert.equal(user.email, account.email);
    assertPublic(user);
  });
});

/* ---------------------------------------------------------------- profile */

describe("PATCH /api/auth/me", () => {
  function patchMe(token: string, body: Record<string, unknown>) {
    return api(server, "PATCH", "/api/auth/me", { token, body });
  }

  async function profile(token: string) {
    return (await me(token)).body.user as Record<string, unknown>;
  }

  it("updates the fields sent, recomputes the initials, and leaves the rest", async () => {
    const account = await register("Maya Okafor");

    const res = await patchMe(account.token, { name: "Jordan Lee", university: "Cornell University" });

    assert.equal(res.status, 200);
    const user = res.body.user as Record<string, unknown>;
    assert.equal(user.name, "Jordan Lee");
    assert.equal(user.avatarInitials, "JL");
    assert.equal(user.university, "Cornell University");
    assert.equal(user.bio, "Grad student.", "bio was not sent, so it is unchanged");
    assert.deepEqual(await profile(account.token), user, "the change was stored");
  });

  it("ignores fields a person may not set on themselves", async () => {
    const account = await register();
    const before = await profile(account.token);

    await patchMe(account.token, {
      email: "someone-else@syr.edu",
      verified: true,
      rating: 5,
      reviewCount: 99,
    });

    const after = await profile(account.token);
    assert.equal(after.email, before.email);
    assert.equal(after.verified, before.verified);
    assert.equal(after.rating, before.rating);
    assert.equal(after.reviewCount, before.reviewCount);
  });

  it("refuses a name or university that registration would refuse", async () => {
    const account = await register("Maya Okafor");

    for (const body of [{ name: "   " }, { name: "M" }, { university: " " }, { name: "x".repeat(81) }]) {
      const res = await patchMe(account.token, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const user = await profile(account.token);
    assert.equal(user.name, "Maya Okafor");
    assert.equal(user.avatarInitials, "MO");
  });

  it("can clear the bio", async () => {
    const account = await register();
    const res = await patchMe(account.token, { bio: "" });
    assert.equal(res.status, 200);
    assert.equal((res.body.user as { bio: string }).bio, "");
  });

  it("requires a token", async () => {
    assert.equal((await api(server, "PATCH", "/api/auth/me", { body: { name: "Hacker" } })).status, 401);
  });
});

/* --------------------------------------------------------------- password */

describe("POST /api/auth/password", () => {
  function change(token: string, currentPassword: string, newPassword: string) {
    return api(server, "POST", "/api/auth/password", {
      token,
      body: { currentPassword, newPassword },
    });
  }

  it("changes the password and hands back a fresh token", async () => {
    const account = await register();

    const res = await change(account.token, PASSWORD, "a brand new passphrase");

    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal((await me(res.body.token as string)).status, 200, "the new token works");
    assert.equal((await login(account.email, "a brand new passphrase")).status, 200);
    assert.equal((await login(account.email, PASSWORD)).status, 401, "the old password is gone");
  });

  it("signs out every other session", async () => {
    const account = await register();
    const otherDevice = (await login(account.email, PASSWORD)).body.token as string;

    await change(account.token, PASSWORD, "a brand new passphrase");

    assert.equal((await me(otherDevice)).status, 401);
    assert.equal((await me(account.token)).status, 401, "including the token used to change it");
  });

  it("answers a wrong current password with 400, which keeps the person signed in", async () => {
    // 401 means "your session is invalid", and the web client signs out on
    // any 401. A typo in this form must not do that.
    const account = await register();

    const res = await change(account.token, "not my password", "a brand new passphrase");

    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Current password is incorrect");
    assert.equal((await me(account.token)).status, 200, "the session is untouched");
    assert.equal((await login(account.email, PASSWORD)).status, 200, "the password is unchanged");
  });

  it("refuses a new password under 8 characters and keeps the old one", async () => {
    const account = await register();
    assert.equal((await change(account.token, PASSWORD, "short")).status, 400);
    assert.equal((await login(account.email, PASSWORD)).status, 200);
  });

  it("requires a token", async () => {
    const res = await api(server, "POST", "/api/auth/password", {
      body: { currentPassword: PASSWORD, newPassword: "a brand new passphrase" },
    });
    assert.equal(res.status, 401);
  });
});

/* --------------------------------------------- registration, briefly */

describe("POST /api/auth/register", () => {
  // Five calls in this block, the signup limiter's allowance for one IP.
  it("stores a hash, never the password, and refuses the same email in any case", async () => {
    const email = nextEmail();
    const first = await api(server, "POST", "/api/auth/register", {
      body: { email, password: PASSWORD, name: "New Person" },
    });
    assert.equal(first.status, 201);
    assertPublic(first.body.user as Record<string, unknown>);
    const { id } = first.body.user as { id: string };
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id) as {
      password_hash: string;
    };
    assert.ok(!row.password_hash.includes(PASSWORD));
    assert.ok(row.password_hash.length > PASSWORD.length);

    const copy = await api(server, "POST", "/api/auth/register", {
      body: { email: email.toUpperCase(), password: PASSWORD, name: "Copycat" },
    });
    assert.equal(copy.status, 409);
  });

  it("refuses an invalid email, a short password and a missing name", async () => {
    const base = { email: `new-${Date.now()}@example.com`, password: PASSWORD, name: "New Person" };
    for (const body of [
      { ...base, email: "not-an-email" },
      { ...base, password: "short" },
      { ...base, name: "" },
    ]) {
      const res = await api(server, "POST", "/api/auth/register", { body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
  });
});

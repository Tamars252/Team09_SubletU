/**
 * TM09-132: the SSO endpoints in development mode (the default under test),
 * where /start signs in an allowed-domain address without Microsoft.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { api, startTestServer } from "../helpers/http.ts";
import type { TestServer } from "../helpers/http.ts";
import { db } from "../../src/db.ts";
import { verifyPassword } from "../../src/lib/crypto.ts";

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.close();
});

const start = (email: string) =>
  fetch(`${server.url}/api/auth/sso/start?email=${encodeURIComponent(email)}`, { redirect: "manual" });

describe("SSO (dev mode)", () => {
  it("advertises itself", async () => {
    const res = await api(server, "GET", "/api/auth/sso/config");
    assert.equal(res.body.enabled, true);
    assert.equal(res.body.devMode, true);
  });

  it("creates a verified, password-less account and signs it in via a one-time code", async () => {
    const res = await start("new.student@syr.edu");
    assert.equal(res.status, 302);
    const loc = new URL(res.headers.get("location") as string);
    assert.equal(loc.pathname, "/sso/complete");
    const code = loc.searchParams.get("code") as string;

    const ex = await api(server, "POST", "/api/auth/sso/exchange", { body: { code } });
    assert.equal(ex.status, 200);
    const user = ex.body.user as { email: string; verified: boolean };
    assert.equal(user.email, "new.student@syr.edu");
    assert.equal(user.verified, true);

    const me = await api(server, "GET", "/api/auth/me", { token: ex.body.token as string });
    assert.equal(me.status, 200);

    // The placeholder hash must never verify, whatever is typed.
    const row = db.prepare("SELECT password_hash FROM users WHERE email = ?").get("new.student@syr.edu") as {
      password_hash: string;
    };
    assert.equal(verifyPassword("sso$none", row.password_hash), false);
    assert.equal(verifyPassword("", row.password_hash), false);

    // Single use.
    const again = await api(server, "POST", "/api/auth/sso/exchange", { body: { code } });
    assert.equal(again.status, 401);
  });

  it("signs an existing password account in as itself instead of duplicating it", async () => {
    await api(server, "POST", "/api/auth/register", {
      body: { email: "dup@syr.edu", password: "password123", name: "Dup Student" },
    });
    await start("dup@syr.edu");
    const n = db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").get("dup@syr.edu") as { n: number };
    assert.equal(n.n, 1);
  });

  it("refuses addresses outside the allowed domains", async () => {
    for (const email of ["x@gmail.com", "x@syr.edu.evil.com", ""]) {
      const res = await start(email);
      assert.equal(res.status, 302);
      assert.match(res.headers.get("location") as string, /\/signin\?sso_error=domain$/);
    }
    const n = db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = ?").get("x@gmail.com") as { n: number };
    assert.equal(n.n, 0);
  });

  it("rejects a made-up exchange code", async () => {
    const res = await api(server, "POST", "/api/auth/sso/exchange", { body: { code: "not-a-real-code-1234" } });
    assert.equal(res.status, 401);
  });
});

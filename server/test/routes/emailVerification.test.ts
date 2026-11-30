/**
 * TM09-138: Verify school email with a six-digit code.
 *
 * One block per acceptance criterion:
 *   1. A code is emailed on register; it expires and is rate-limited.
 *   2. (The VerifyEmail screen lives in web/ and is covered there.)
 *   3. Unverified users are blocked from posting and messaging.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../../src/db.ts";
import { setMailTransport } from "../../src/lib/mailer.ts";
import type { Mail } from "../../src/lib/mailer.ts";
import { CODE_TTL_MS, MAX_ATTEMPTS, issueCode } from "../../src/lib/verification.ts";
import { api, seedListing, seedUser, startTestServer } from "../helpers/http.ts";
import type { TestServer } from "../helpers/http.ts";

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

const lastCode = () => /\b(\d{6})\b/.exec(sent[sent.length - 1]?.text ?? "")?.[1] ?? "";
const isVerified = (id: string) =>
  (db.prepare("SELECT verified FROM users WHERE id = ?").get(id) as { verified: number }).verified === 1;
const verify = (token: string, code: string) =>
  api(server, "POST", "/api/auth/verify", { token, body: { code } });
const resend = (token: string) => api(server, "POST", "/api/auth/verify/resend", { token });
// Skip the resend cooldown by back-dating when the last code went out.
const ageLastSend = (id: string) =>
  db.prepare("UPDATE email_verifications SET sent_at = ? WHERE user_id = ?").run(new Date(0).toISOString(), id);

/* ------------------------------------------------------------------- AC1 */

describe("AC1: a code is emailed on register", () => {
  it("emails a six-digit code to a .edu address and leaves the account unverified", async () => {
    sent = [];
    const res = await api(server, "POST", "/api/auth/register", {
      body: { email: "casey@syr.edu", password: "correct horse battery", name: "Casey Student" },
    });
    assert.equal(res.status, 201);
    assert.equal((res.body.user as { verified: boolean }).verified, false);
    assert.deepEqual(res.body.verification, { required: true, schoolEmail: true, emailSent: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "casey@syr.edu");
    assert.match(sent[0].text, /\b\d{6}\b/);
  });

  it("does not email a code to a non-school address, and says it cannot be verified", async () => {
    sent = [];
    const res = await api(server, "POST", "/api/auth/register", {
      body: { email: "casey@gmail.com", password: "correct horse battery", name: "Casey Other" },
    });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.verification, { required: true, schoolEmail: false, emailSent: false });
    assert.equal(sent.length, 0);

    const token = res.body.token as string;
    const again = await resend(token);
    assert.equal(again.status, 400);
    assert.match(String(again.body.error), /\.edu/);
  });

  it("still creates the account when the email cannot be sent", async () => {
    setMailTransport(async () => {
      throw new Error("smtp down");
    });
    const res = await api(server, "POST", "/api/auth/register", {
      body: { email: "drew@syr.edu", password: "correct horse battery", name: "Drew Student" },
    });
    setMailTransport(async (mail) => {
      sent.push(mail);
    });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.verification, { required: true, schoolEmail: true, emailSent: false });
  });
});

describe("AC1: the code verifies the account", () => {
  it("accepts the right code, spaces and all, and marks the account verified", async () => {
    const u = seedUser("Una", { verified: false });
    sent = [];
    ageLastSend(u.id);
    assert.equal((await resend(u.token)).status, 200);
    const res = await verify(u.token, ` ${lastCode().slice(0, 3)} ${lastCode().slice(3)} `);
    assert.equal(res.status, 200);
    assert.equal((res.body.user as { verified: boolean }).verified, true);
    assert.equal(isVerified(u.id), true);
  });

  it("rejects a malformed code before spending an attempt", async () => {
    const u = seedUser("Una", { verified: false });
    issueCode(u.id);
    const res = await verify(u.token, "12ab56");
    assert.equal(res.status, 400);
    assert.match(String(res.body.error), /6-digit/);
    const row = db.prepare("SELECT attempts FROM email_verifications WHERE user_id = ?").get(u.id) as {
      attempts: number;
    };
    assert.equal(row.attempts, 0);
  });

  it("requires sign-in", async () => {
    assert.equal((await api(server, "POST", "/api/auth/verify", { body: { code: "123456" } })).status, 401);
    assert.equal((await api(server, "POST", "/api/auth/verify/resend")).status, 401);
  });

  it("is a no-op for an account that is already verified", async () => {
    const u = seedUser("Una");
    assert.equal((await verify(u.token, "000000")).status, 200);
  });
});

describe("AC1: the code expires and is rate-limited", () => {
  it("rejects an expired code and asks for a new one", async () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id, Date.now() - CODE_TTL_MS - 1000);
    const res = await verify(u.token, code);
    assert.equal(res.status, 400);
    assert.match(String(res.body.error), /expired/);
    assert.equal((res.body.details as { code: string }).code, "code_expired");
    assert.equal(isVerified(u.id), false);
  });

  it("counts down wrong guesses, then locks even the right code until a new one is sent", async () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id);
    const wrong = code === "000000" ? "111111" : "000000";

    const first = await verify(u.token, wrong);
    assert.equal(first.status, 400);
    assert.equal((first.body.details as { attemptsLeft: number }).attemptsLeft, MAX_ATTEMPTS - 1);
    assert.match(String(first.body.error), /4 tries left/);

    for (let i = 1; i < MAX_ATTEMPTS; i++) await verify(u.token, wrong);
    const locked = await verify(u.token, code);
    assert.equal(locked.status, 400);
    assert.equal((locked.body.details as { code: string }).code, "code_locked");
    assert.equal(isVerified(u.id), false);

    // A new code clears the lock.
    sent = [];
    ageLastSend(u.id);
    assert.equal((await resend(u.token)).status, 200);
    assert.equal((await verify(u.token, lastCode())).status, 200);
    assert.equal(isVerified(u.id), true);
  });

  it("makes the old code useless once a new one is sent", async () => {
    const u = seedUser("Una", { verified: false });
    sent = [];
    ageLastSend(u.id);
    await resend(u.token);
    const first = lastCode();
    ageLastSend(u.id);
    await resend(u.token);
    let second = lastCode();
    assert.equal(sent.length, 2);
    if (second === first) return; // a one-in-a-million repeat cannot distinguish old from new
    assert.equal((await verify(u.token, first)).status, 400);
    assert.equal((await verify(u.token, second)).status, 200);
  });

  it("makes people wait between resends, and says how long", async () => {
    const u = seedUser("Una", { verified: false });
    sent = [];
    ageLastSend(u.id);
    assert.equal((await resend(u.token)).status, 200);
    const second = await resend(u.token);
    assert.equal(second.status, 429);
    const wait = (second.body.details as { retryAfterSeconds: number }).retryAfterSeconds;
    assert.ok(wait > 0 && wait <= 60, `retryAfterSeconds was ${wait}`);
    assert.equal(sent.length, 1);
  });

  it("reports a delivery failure instead of pretending the email went out", async () => {
    const u = seedUser("Una", { verified: false });
    setMailTransport(async () => {
      throw new Error("smtp down");
    });
    const res = await resend(u.token);
    setMailTransport(async (mail) => {
      sent.push(mail);
    });
    assert.equal(res.status, 500);
    assert.equal((res.body.details as { code: string }).code, "email_failed");
  });

  it("limits how many verify requests one account can make", async () => {
    const u = seedUser("Una", { verified: false });
    issueCode(u.id);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await verify(u.token, "000000")).status;
    assert.equal(last, 429);
  });
});

/* ------------------------------------------------------------------- AC3 */

describe("AC3: unverified users are blocked from posting and messaging", () => {
  const blocked = (res: { status: number; body: Record<string, unknown> }) => {
    assert.equal(res.status, 403);
    assert.equal((res.body.details as { code: string }).code, "email_not_verified");
  };

  it("blocks creating a listing", async () => {
    const u = seedUser("Una", { verified: false });
    blocked(await api(server, "POST", "/api/listings", { token: u.token, body: {} }));
  });

  it("blocks uploading a photo", async () => {
    const host = seedUser("Hank");
    const listing = seedListing(host.id);
    const u = seedUser("Una", { verified: false });
    blocked(await api(server, "POST", `/api/listings/${listing}/photos`, { token: u.token, body: {} }));
  });

  it("blocks starting a conversation and sending a message", async () => {
    const host = seedUser("Hank");
    const listing = seedListing(host.id);
    const u = seedUser("Una", { verified: false });
    blocked(
      await api(server, "POST", "/api/messages/conversations", {
        token: u.token,
        body: { listingId: listing, message: "Hi!" },
      }),
    );
    blocked(await api(server, "POST", "/api/messages/conversations/cnv_x/messages", { token: u.token, body: { body: "Hi" } }));
  });

  it("lets a verified user through to the route's own validation", async () => {
    const u = seedUser("Una");
    const res = await api(server, "POST", "/api/listings", { token: u.token, body: {} });
    assert.notEqual(res.status, 403);
  });

  it("still lets an unverified user browse and save", async () => {
    const host = seedUser("Hank");
    const listing = seedListing(host.id);
    const u = seedUser("Una", { verified: false });
    assert.equal((await api(server, "GET", "/api/saved", { token: u.token })).status, 200);
    assert.equal((await api(server, "POST", "/api/saved", { token: u.token, body: { listingId: listing } })).status, 201);
  });

  it("verifying lifts the block", async () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id);
    assert.equal((await verify(u.token, code)).status, 200);
    const res = await api(server, "POST", "/api/listings", { token: u.token, body: {} });
    assert.notEqual(res.status, 403);
  });
});

/**
 * TM09-116: the in-memory fixed-window rate limiter and its email key.
 *
 * No helpers/env.ts: src/lib/rateLimit.ts pulls in src/lib/http.ts and express
 * types only, so there is no config or database to redirect. Following
 * test/lib/http.test.ts.
 *
 * The limiter is an express middleware, so the tests drive it with the two
 * fields it actually reads — req.ip and req.body — rather than standing up a
 * server. Time is driven by node:test's mock timers, so the window-reset test
 * costs no wall-clock at all; a test that really waited out a window would be
 * the slowest thing in the suite and would still be flaky under load.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request, Response } from "express";
import { emailKey, rateLimit } from "../../src/lib/rateLimit.ts";
import { HttpError } from "../../src/lib/http.ts";

type Call = { passed: boolean; error: HttpError | null; headers: Record<string, string> };

function fakeReq(over: { ip?: string; body?: unknown } = {}): Request {
  return { ip: over.ip ?? "1.2.3.4", body: over.body } as unknown as Request;
}

/** Runs the middleware once and reports what it did. */
function hit(handler: ReturnType<typeof rateLimit>, req: Request = fakeReq()): Call {
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
  } as unknown as Response;

  const call: Call = { passed: false, error: null, headers };
  handler(req, res, ((err?: unknown) => {
    if (err === undefined) call.passed = true;
    else call.error = err as HttpError;
  }) as never);
  return call;
}

describe("rateLimit allows the quota then blocks", () => {
  it("lets exactly `limit` requests through, then refuses", () => {
    const limiter = rateLimit({ limit: 3, windowMs: 60_000 });

    for (let i = 1; i <= 3; i += 1) {
      const call = hit(limiter);
      assert.equal(call.passed, true, `request ${i} should pass`);
      assert.equal(call.error, null);
    }

    const blocked = hit(limiter);
    assert.equal(blocked.passed, false);
    assert.ok(blocked.error instanceof HttpError);
    assert.equal(blocked.error?.status, 429);
  });

  it("keeps refusing once over the limit", () => {
    const limiter = rateLimit({ limit: 1, windowMs: 60_000 });
    assert.equal(hit(limiter).passed, true);
    assert.equal(hit(limiter).passed, false);
    assert.equal(hit(limiter).passed, false);
    assert.equal(hit(limiter).passed, false);
  });

  it("sets Retry-After and carries the same wait in the error details", () => {
    const limiter = rateLimit({ limit: 1, windowMs: 60_000 });
    hit(limiter);
    const blocked = hit(limiter);

    assert.equal(blocked.headers["Retry-After"], "60");
    assert.deepStrictEqual(blocked.error?.details, { retryAfterSeconds: 60 });
    assert.equal(blocked.error?.message, "Too many attempts — try again shortly");
  });

  it("never reports a wait below one second", () => {
    // Math.max(1, ...) matters: a sub-second remainder would otherwise tell
    // the client "Retry-After: 0", which reads as "retry immediately".
    const limiter = rateLimit({ limit: 1, windowMs: 200 });
    hit(limiter);
    const blocked = hit(limiter);
    assert.equal(blocked.headers["Retry-After"], "1");
    assert.deepStrictEqual(blocked.error?.details, { retryAfterSeconds: 1 });
  });

  it("counts each key separately", () => {
    const limiter = rateLimit({ limit: 1, windowMs: 60_000 });
    assert.equal(hit(limiter, fakeReq({ ip: "1.1.1.1" })).passed, true);
    assert.equal(hit(limiter, fakeReq({ ip: "2.2.2.2" })).passed, true);
    assert.equal(hit(limiter, fakeReq({ ip: "1.1.1.1" })).passed, false);
    assert.equal(hit(limiter, fakeReq({ ip: "2.2.2.2" })).passed, false);
  });

  it("buckets a request with no ip under a single 'unknown' key", () => {
    const limiter = rateLimit({ limit: 1, windowMs: 60_000 });
    assert.equal(hit(limiter, { body: undefined } as unknown as Request).passed, true);
    assert.equal(hit(limiter, { body: undefined } as unknown as Request).passed, false);
  });

  it("uses a custom keyFor when one is given", () => {
    const limiter = rateLimit({
      limit: 1,
      windowMs: 60_000,
      keyFor: (req) => (req.body as { user?: string } | undefined)?.user ?? "anon",
    });
    // Same IP, different key: both get their own quota.
    assert.equal(hit(limiter, fakeReq({ body: { user: "a" } })).passed, true);
    assert.equal(hit(limiter, fakeReq({ body: { user: "b" } })).passed, true);
    assert.equal(hit(limiter, fakeReq({ body: { user: "a" } })).passed, false);
  });
});

describe("rateLimit window reset", () => {
  it("opens a fresh quota once the window has passed", (t) => {
    // Enable before rateLimit() is called so the sweep interval it registers
    // is the mocked one and nothing is left running after the test.
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });

    const limiter = rateLimit({ limit: 2, windowMs: 60_000 });

    assert.equal(hit(limiter).passed, true);
    assert.equal(hit(limiter).passed, true);
    assert.equal(hit(limiter).passed, false);

    // One millisecond short of the window: still inside it.
    t.mock.timers.tick(59_999);
    assert.equal(hit(limiter).passed, false);

    // The window closes and the next request starts a new one.
    t.mock.timers.tick(1);
    assert.equal(hit(limiter).passed, true);
    assert.equal(hit(limiter).passed, true);
    assert.equal(hit(limiter).passed, false);
  });

  it("is a fixed window, not a sliding one: blocked hits do not extend it", (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
    const limiter = rateLimit({ limit: 1, windowMs: 10_000 });

    assert.equal(hit(limiter).passed, true);
    for (let i = 0; i < 5; i += 1) {
      t.mock.timers.tick(1_000);
      assert.equal(hit(limiter).passed, false);
    }

    // 5s of refusals did not push the reset out: the original window still
    // ends 10s after the first request.
    t.mock.timers.tick(5_000);
    assert.equal(hit(limiter).passed, true);
  });

  it("counts down Retry-After as the window drains", (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
    const limiter = rateLimit({ limit: 1, windowMs: 60_000 });

    hit(limiter);
    assert.equal(hit(limiter).headers["Retry-After"], "60");
    t.mock.timers.tick(30_000);
    assert.equal(hit(limiter).headers["Retry-After"], "30");
    t.mock.timers.tick(29_500);
    assert.equal(hit(limiter).headers["Retry-After"], "1");
  });
});

describe("emailKey", () => {
  it("combines the ip with the email so one account is one bucket", () => {
    assert.equal(
      emailKey(fakeReq({ ip: "1.2.3.4", body: { email: "a@syr.edu" } })),
      "1.2.3.4:a@syr.edu",
    );
  });

  it("lower-cases and trims the email", () => {
    const expected = "1.2.3.4:a@syr.edu";
    assert.equal(emailKey(fakeReq({ body: { email: "  A@SYR.EDU  " } })), expected);
    assert.equal(emailKey(fakeReq({ body: { email: "A@Syr.Edu" } })), expected);
    assert.equal(emailKey(fakeReq({ body: { email: "\ta@syr.edu\n" } })), expected);
  });

  it("falls back to an empty email when the body has none or it is not a string", () => {
    assert.equal(emailKey(fakeReq({ body: {} })), "1.2.3.4:");
    assert.equal(emailKey(fakeReq({ body: undefined })), "1.2.3.4:");
    assert.equal(emailKey(fakeReq({ body: { email: 42 } })), "1.2.3.4:");
    assert.equal(emailKey(fakeReq({ body: { email: null } })), "1.2.3.4:");
  });

  it("falls back to 'unknown' when there is no ip", () => {
    assert.equal(
      emailKey({ body: { email: "a@syr.edu" } } as unknown as Request),
      "unknown:a@syr.edu",
    );
  });

  it("keeps two accounts behind one ip apart, and one account across two ips apart", () => {
    const a = emailKey(fakeReq({ ip: "1.1.1.1", body: { email: "a@syr.edu" } }));
    const b = emailKey(fakeReq({ ip: "1.1.1.1", body: { email: "b@syr.edu" } }));
    const sameAccountElsewhere = emailKey(fakeReq({ ip: "2.2.2.2", body: { email: "a@syr.edu" } }));

    assert.notEqual(a, b);
    // Documents a consequence worth knowing: the ip is part of the key, so a
    // credential-stuffing run spread across addresses gets a fresh quota for
    // each one. The per-ip limiter in front of it is what bounds that.
    assert.notEqual(a, sameAccountElsewhere);
  });
});

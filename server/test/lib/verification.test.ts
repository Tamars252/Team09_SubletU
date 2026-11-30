/**
 * TM09-138: the rules behind the six-digit code — what it looks like, how long
 * it lives, how many wrong guesses it survives, and that only a hash is stored.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { db } from "../../src/db.ts";
import {
  CODE_LENGTH,
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  checkCode,
  generateCode,
  isSchoolEmail,
  issueCode,
  resendWaitSeconds,
} from "../../src/lib/verification.ts";
import { seedUser } from "../helpers/http.ts";

const verified = (id: string) =>
  (db.prepare("SELECT verified FROM users WHERE id = ?").get(id) as { verified: number }).verified === 1;

describe("generateCode", () => {
  it("is always exactly six digits, including leading zeros", () => {
    for (let i = 0; i < 500; i++) assert.match(generateCode(), new RegExp(`^\\d{${CODE_LENGTH}}$`));
  });
});

describe("isSchoolEmail", () => {
  it("accepts .edu addresses and nothing else", () => {
    assert.equal(isSchoolEmail("a@syr.edu"), true);
    assert.equal(isSchoolEmail("a@SYR.EDU"), true);
    assert.equal(isSchoolEmail("a@gmail.com"), false);
    assert.equal(isSchoolEmail("a@edu.example.com"), false);
    assert.equal(isSchoolEmail("not-an-email"), false);
  });
});

describe("checkCode", () => {
  it("verifies the account on the right code, once", () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id);
    assert.deepEqual(checkCode(u.id, code), { kind: "ok" });
    assert.equal(verified(u.id), true);
    // The code is spent.
    assert.deepEqual(checkCode(u.id, code), { kind: "none" });
  });

  it("stores only a hash of the code", () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id);
    const row = db.prepare("SELECT code_hash FROM email_verifications WHERE user_id = ?").get(u.id) as {
      code_hash: string;
    };
    assert.notEqual(row.code_hash, code);
    assert.match(row.code_hash, /^[0-9a-f]{64}$/);
  });

  it("counts down the wrong guesses, then locks the code", () => {
    const u = seedUser("Una", { verified: false });
    const code = issueCode(u.id);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = MAX_ATTEMPTS - 1; left >= 1; left--) {
      assert.deepEqual(checkCode(u.id, wrong), { kind: "wrong", attemptsLeft: left });
    }
    assert.deepEqual(checkCode(u.id, wrong), { kind: "locked" });
    // Even the right code is refused once locked: the cap is what protects a six-digit space.
    assert.deepEqual(checkCode(u.id, code), { kind: "locked" });
    assert.equal(verified(u.id), false);
  });

  it("expires after the lifetime and then asks for a new code", () => {
    const u = seedUser("Una", { verified: false });
    const now = Date.now();
    const code = issueCode(u.id, now);
    assert.deepEqual(checkCode(u.id, code, now + CODE_TTL_MS - 1), { kind: "ok" });

    const v = seedUser("Vic", { verified: false });
    const late = issueCode(v.id, now);
    assert.deepEqual(checkCode(v.id, late, now + CODE_TTL_MS), { kind: "expired" });
    assert.equal(verified(v.id), false);
  });

  it("replaces the old code when a new one is issued", () => {
    const u = seedUser("Una", { verified: false });
    const first = issueCode(u.id);
    let second = issueCode(u.id);
    while (second === first) second = issueCode(u.id);
    assert.equal(checkCode(u.id, first).kind, "wrong");
    assert.deepEqual(checkCode(u.id, second), { kind: "ok" });
  });

  it("says so when no code was ever sent", () => {
    const u = seedUser("Una", { verified: false });
    assert.deepEqual(checkCode(u.id, "123456"), { kind: "none" });
  });
});

describe("resendWaitSeconds", () => {
  it("is zero before any code, then counts down the cooldown", () => {
    const u = seedUser("Una", { verified: false });
    assert.equal(resendWaitSeconds(u.id), 0);
    const now = Date.now();
    issueCode(u.id, now);
    assert.equal(resendWaitSeconds(u.id, now), RESEND_COOLDOWN_MS / 1000);
    assert.equal(resendWaitSeconds(u.id, now + 20_000), 40);
    assert.equal(resendWaitSeconds(u.id, now + RESEND_COOLDOWN_MS), 0);
  });
});

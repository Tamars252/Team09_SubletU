/**
 * TM09-138: the logic behind the VerifyEmail screen — what counts as a code,
 * how the resend cooldown reads, and what each server failure tells the person.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CODE_LENGTH,
  isCompleteCode,
  isSchoolEmail,
  mapVerifyError,
  normalizeCode,
  resendLabel,
  secondsLeft,
} from "../src/auth/verify.ts";
import { OFFLINE_MESSAGE } from "../src/lib/apiError.ts";

const err = (status: number, message: string, details: Record<string, unknown> = {}) => ({
  status,
  message,
  details,
});

describe("normalizeCode", () => {
  it("keeps digits only, so a pasted '123 456' works", () => {
    assert.equal(normalizeCode("123 456"), "123456");
    assert.equal(normalizeCode(" 12-34-56 "), "123456");
    assert.equal(normalizeCode("abc"), "");
  });

  it("cuts to the code length", () => {
    assert.equal(normalizeCode("12345678"), "123456");
    assert.equal(normalizeCode("12345678").length, CODE_LENGTH);
  });
});

describe("isCompleteCode", () => {
  it("wants exactly six digits", () => {
    assert.equal(isCompleteCode("123456"), true);
    assert.equal(isCompleteCode("000000"), true);
    assert.equal(isCompleteCode("12345"), false);
    assert.equal(isCompleteCode("1234567"), false);
    assert.equal(isCompleteCode("12345a"), false);
  });
});

describe("isSchoolEmail", () => {
  it("matches the server: .edu only", () => {
    assert.equal(isSchoolEmail("a@syr.edu"), true);
    assert.equal(isSchoolEmail("a@SYR.EDU"), true);
    assert.equal(isSchoolEmail("a@gmail.com"), false);
  });
});

describe("resend cooldown", () => {
  it("counts whole seconds up to the moment it is ready, never below zero", () => {
    assert.equal(secondsLeft(10_000, 0), 10);
    assert.equal(secondsLeft(10_000, 9_001), 1);
    assert.equal(secondsLeft(10_000, 10_000), 0);
    assert.equal(secondsLeft(10_000, 20_000), 0);
  });

  it("labels the button with the wait, then plainly once it is ready", () => {
    assert.equal(resendLabel(42), "Send a new code in 42s");
    assert.equal(resendLabel(0), "Send a new code");
  });
});

describe("mapVerifyError", () => {
  it("tells someone who is offline that, not that their code is wrong", () => {
    for (const e of [err(0, "x"), new TypeError("Failed to fetch"), err(503, "Bad Gateway")]) {
      assert.deepEqual(mapVerifyError(e), { message: OFFLINE_MESSAGE, kind: "offline" });
    }
  });

  it("keeps the server's wording for a wrong code, with the tries left", () => {
    const out = mapVerifyError(err(400, "That code isn't right. 3 tries left.", { code: "code_wrong", attemptsLeft: 3 }));
    assert.equal(out.kind, "wrong");
    assert.match(out.message, /3 tries left/);
  });

  it("resets the input when the code is expired, locked or missing", () => {
    for (const code of ["code_expired", "code_locked", "code_none"]) {
      assert.equal(mapVerifyError(err(400, "msg", { code })).kind, "reset");
    }
  });

  it("turns a 429 into a wait with its length", () => {
    const out = mapVerifyError(err(429, "slow down", { retryAfterSeconds: 42 }));
    assert.equal(out.kind, "wait");
    assert.equal(out.retryAfterSeconds, 42);
    assert.match(out.message, /42 seconds/);
  });

  it("copes with a 429 that carries no wait", () => {
    const out = mapVerifyError(err(429, "slow down"));
    assert.equal(out.kind, "wait");
    assert.equal(out.retryAfterSeconds, undefined);
    assert.match(out.message, /Too many attempts/);
  });

  it("recognises an address that can never be verified", () => {
    const out = mapVerifyError(err(400, "Only school (.edu) email addresses can be verified"));
    assert.equal(out.kind, "unverifiable");
  });

  it("falls back for anything else", () => {
    assert.equal(mapVerifyError(err(500, "We couldn't send the email right now. Try again shortly.", { code: "email_failed" })).kind, "other");
    assert.equal(mapVerifyError("boom").kind, "other");
    assert.equal(mapVerifyError(undefined).kind, "other");
  });
});

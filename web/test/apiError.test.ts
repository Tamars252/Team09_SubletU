/**
 * TM09-144: an unreachable server is reported the same specific way on every
 * screen, and real API errors keep the message the server wrote.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OFFLINE_MESSAGE, describeApiError, isUnreachable } from "../src/lib/apiError.ts";

const apiError = (status: number, message: string) => ({ status, message });

describe("isUnreachable", () => {
  it("treats status 0 (the client's wrapper for a failed fetch) as unreachable", () => {
    assert.equal(isUnreachable(apiError(0, "Couldn't reach it")), true);
  });

  it("treats a raw fetch TypeError as unreachable", () => {
    assert.equal(isUnreachable(new TypeError("Failed to fetch")), true);
  });

  it("treats gateway statuses as unreachable", () => {
    for (const status of [502, 503, 504]) assert.equal(isUnreachable(apiError(status, "x")), true);
  });

  it("does not treat real API answers as unreachable", () => {
    for (const status of [400, 401, 404, 409, 429, 500]) {
      assert.equal(isUnreachable(apiError(status, "x")), false);
    }
  });

  it("ignores values that are not errors", () => {
    for (const value of [null, undefined, "boom", 42]) assert.equal(isUnreachable(value), false);
  });
});

describe("describeApiError", () => {
  it("gives every unreachable failure the same specific message", () => {
    assert.equal(describeApiError(apiError(0, "anything"), "fallback"), OFFLINE_MESSAGE);
    assert.equal(describeApiError(new TypeError("Failed to fetch"), "fallback"), OFFLINE_MESSAGE);
    assert.equal(describeApiError(apiError(503, "Service Unavailable"), "fallback"), OFFLINE_MESSAGE);
  });

  it("says what to do rather than blaming the person", () => {
    assert.match(OFFLINE_MESSAGE, /can't reach the server/i);
    assert.match(OFFLINE_MESSAGE, /try again/i);
  });

  it("keeps the server's own message for an ordinary API error", () => {
    assert.equal(describeApiError(apiError(404, "Listing not found"), "fallback"), "Listing not found");
  });

  it("falls back for errors that carry no usable message", () => {
    assert.equal(describeApiError(apiError(500, "  "), "fallback"), "fallback");
    assert.equal(describeApiError(new Error("boom"), "fallback"), "fallback");
    assert.equal(describeApiError(undefined, "fallback"), "fallback");
  });
});

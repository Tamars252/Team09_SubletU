import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ssoErrorMessage, ssoStartUrl } from "../src/auth/sso.ts";

describe("ssoErrorMessage", () => {
  it("is undefined without a code", () => {
    assert.equal(ssoErrorMessage(null), undefined);
    assert.equal(ssoErrorMessage(""), undefined);
  });
  it("maps known codes", () => {
    assert.match(ssoErrorMessage("domain") as string, /@syr\.edu/);
    assert.match(ssoErrorMessage("denied") as string, /cancelled/);
  });
  it("never echoes an unknown code", () => {
    const msg = ssoErrorMessage("<script>alert(1)</script>") as string;
    assert.doesNotMatch(msg, /script/);
    assert.equal(msg, ssoErrorMessage("failed"));
  });
});

describe("ssoStartUrl", () => {
  it("has no query in production mode", () => {
    assert.equal(ssoStartUrl(), "/api/auth/sso/start");
  });
  it("encodes the dev address", () => {
    assert.equal(ssoStartUrl(" a+b@syr.edu "), "/api/auth/sso/start?email=a%2Bb%40syr.edu");
  });
});

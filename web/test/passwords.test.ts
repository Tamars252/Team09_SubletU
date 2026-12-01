/**
 * TM09-135: the browser side of the password policy and password reset.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapAuthError } from "../src/auth/errors.ts";
import { METER_HINT, passwordMeter } from "../src/auth/passwordMeter.ts";
import { deadLinkReason, readResetToken } from "../src/auth/reset.ts";
import { validateNewPassword, validateRegister } from "../src/auth/validation.ts";

describe("the strength meter is length-based", () => {
  it("counts towards 15, in characters, while the password is short", () => {
    assert.equal(passwordMeter(""), null, "the hint shows instead");
    assert.match(METER_HINT, /At least 15 characters/);
    assert.deepEqual(passwordMeter("tangerine"), { score: 1, label: "9 of 15 characters" });
    assert.deepEqual(passwordMeter("tangerine ka"), { score: 2, label: "12 of 15 characters" });
  });

  it("calls a long password Good or Strong whatever characters it uses", () => {
    assert.deepEqual(passwordMeter("tangerine kayak"), { score: 4, label: "Good" });
    assert.deepEqual(passwordMeter("tangerine kayak moonlight"), { score: 5, label: "Strong" });
  });

  it("no longer rewards capitals, digits and symbols", () => {
    // The old meter scored this Good: four character types, eight unique.
    assert.deepEqual(passwordMeter("Passw0rd!"), { score: 1, label: "9 of 15 characters" });
    assert.deepEqual(passwordMeter("Passw0rd!Passw0rd!"), { score: 1, label: "Too easy to guess" });
  });

  it("flags a password built from the person's own name or email", () => {
    const meter = passwordMeter("MayaOkafor123456", { name: "Maya Okafor", email: "maya@syr.edu" });
    assert.deepEqual(meter, { score: 1, label: "Too close to your name or email" });
  });

  it("counts an emoji as one character", () => {
    assert.equal(passwordMeter("🏠🔑🌙")?.label, "3 of 15 characters");
  });
});

describe("form validation uses the same policy", () => {
  it("refuses common and personal passwords before anything is sent", () => {
    assert.match(String(validateNewPassword("Password123456789")), /too common/);
    const errors = validateRegister({
      name: "Maya Okafor",
      email: "maya@syr.edu",
      password: "MayaOkafor123456",
      confirm: "MayaOkafor123456",
    });
    assert.match(String(errors.password), /name or email/);
  });

  it("treats a password of only spaces as empty", () => {
    assert.equal(validateNewPassword("                "), "Choose a password.");
  });
});

describe("reset links", () => {
  const token = "Zx0_aB-9".repeat(5) + "abc";

  it("reads the token from the link's fragment", () => {
    assert.equal(readResetToken(`#token=${token}`), token);
    assert.equal(readResetToken(`token=${token}`), token, "with or without the #");
  });

  it("refuses a missing or malformed token instead of sending it", () => {
    for (const hash of ["", "#", "#token=", "#token=short", "#token=has%20space%20in%20it%20and%20more", "#other=x"]) {
      assert.equal(readResetToken(hash), null, hash);
    }
  });

  it("tells an expired link from a used or replaced one", () => {
    assert.equal(deadLinkReason({ status: 400, message: "", details: { code: "reset_expired" } }), "expired");
    assert.equal(deadLinkReason({ status: 400, message: "", details: { code: "reset_invalid" } }), "invalid");
    assert.equal(deadLinkReason({ status: 400, message: "", details: { code: "password_common" } }), null);
    assert.equal(deadLinkReason(new Error("offline")), null);
  });

  it("puts the server's policy message on the field it names", () => {
    const mapped = mapAuthError(
      { status: 400, message: "That password is too common or too easy to guess.", details: { field: "newPassword", code: "password_common" } },
      "register",
    );
    assert.deepEqual(mapped, {
      formMessage: undefined,
      fieldErrors: { newPassword: "That password is too common or too easy to guess." },
    });
  });
});

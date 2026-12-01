/**
 * TM09-135 AC1: a length-based password policy with no composition rules,
 * aligned with NIST SP 800-63B-4 §3.1.1.2.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  checkPassword,
  normalizePassword,
  passwordLength,
  passwordProblemMessage,
} from "../../src/lib/passwordPolicy.ts";

describe("length is the rule", () => {
  it("requires 15 characters, NIST's minimum for a single-factor password", () => {
    assert.equal(MIN_PASSWORD_LENGTH, 15);
    assert.equal(checkPassword("tangerine kayak"), null, "exactly 15");
    assert.equal(checkPassword("tangerine kaya"), "too_short", "14");
  });

  it("allows long passphrases, well past NIST's 64", () => {
    assert.ok(MAX_PASSWORD_LENGTH >= 64);
    const long = "a quiet walk to the lake before class ".repeat(5).trim();
    assert.ok(passwordLength(long) > 64);
    assert.equal(checkPassword(long), null);
    assert.equal(checkPassword("x".repeat(MAX_PASSWORD_LENGTH) + "yz"), "too_long");
  });

  it("counts Unicode code points, so an emoji or accented letter is one character", () => {
    assert.equal(passwordLength("🏠🏠🏠"), 3, "not 6 UTF-16 units");
    // Ten emoji: 20 UTF-16 units, which a .length check would wrongly accept.
    assert.equal(checkPassword("🏠🔑🌙🌲🚲🎒📚🎧🍎🚌"), "too_short");
    assert.equal(checkPassword("crème brûlée at noon"), null);
  });

  it("treats the same word typed on two keyboards as the same password (NFC)", () => {
    const composed = "café on castle street";
    const decomposed = "café on castle street";
    assert.notEqual(composed, decomposed);
    assert.equal(normalizePassword(composed), normalizePassword(decomposed));
    assert.equal(passwordLength(composed), passwordLength(decomposed));
  });

  it("ignores spaces at the ends, and keeps the ones in the middle", () => {
    assert.equal(normalizePassword("  tangerine kayak  "), "tangerine kayak");
    assert.equal(checkPassword("  tangerine kaya  "), "too_short", "the padding does not count");
  });
});

describe("no composition rules", () => {
  it("accepts long passwords of only lower-case letters, only digits mixed in words, or only spaces between words", () => {
    for (const password of [
      "tangerinekayakmoon",
      "four old maps under the bed",
      "violet harbor ninety two",
      "日曜日の朝はいつも図書館で勉強する",
    ]) {
      assert.equal(checkPassword(password), null, password);
    }
  });

  it("does not let symbols and capitals rescue a short or common password", () => {
    assert.equal(checkPassword("Tr0ub4dor&3"), "too_short");
    assert.equal(checkPassword("P@ssw0rd!P@ssw0rd!"), "common");
  });
});

describe("the blocklist", () => {
  it("refuses common passwords, however they are dressed up", () => {
    for (const password of [
      "passwordpassword",
      "Password123456789",
      "P@$$w0rd12345678!",
      "iloveyouforever",
      "correct horse battery staple",
      "Syracuse University",
      "subletu2027subletu",
    ]) {
      assert.equal(checkPassword(password), "common", password);
    }
  });

  it("refuses repeated and sequential characters", () => {
    for (const password of [
      "aaaaaaaaaaaaaaaa",
      "abcabcabcabcabcabc",
      "123456789012345",
      "987654321098765",
      "abcdefghijklmnop",
      "qwertyuiopasdfgh",
      "1qaz2wsx3edc4rfv",
    ]) {
      assert.equal(checkPassword(password), "common", password);
    }
  });

  it("checks the whole password, not words inside it", () => {
    for (const password of ["my dragon ate tuesday", "summer sublet near otto's", "password manager in my pocket"]) {
      assert.equal(checkPassword(password), null, password);
    }
  });

  it("refuses the person's own name or email, alone or with digits", () => {
    const context = { email: "maya.okafor@syr.edu", name: "Maya Okafor" };
    for (const password of ["maya.okafor@syr.edu", "MayaOkafor123456", "mayaokafor2027!!", "okaforokaforokafor"]) {
      assert.equal(checkPassword(password, context), "personal", password);
    }
    assert.equal(checkPassword("maya climbs every sunday", context), null, "using a name inside a phrase is fine");
    assert.equal(checkPassword("MayaOkafor123456"), null, "without the context it is just a password");
  });
});

describe("rejections say why and what to do", () => {
  it("has a message for each problem, with a way forward", () => {
    assert.match(passwordProblemMessage("too_short"), /at least 15 characters\. A few unrelated words/);
    assert.match(passwordProblemMessage("common"), /too common.*Try a few unrelated words/);
    assert.match(passwordProblemMessage("personal"), /name or email/);
    assert.match(passwordProblemMessage("too_long"), /at most 200/);
  });
});

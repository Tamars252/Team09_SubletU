/**
 * TM09-116: encryptJson / decryptJson — the AES-256-GCM pair behind
 * ScreenSettings.EncryptData() and DecryptData().
 *
 * The key is derived once, at module load, from config.settingsSecret:
 *
 *     const settingsKey = crypto.createHash("sha256").update(config.settingsSecret).digest();
 *
 * so `helpers/env.ts` has to be imported FIRST — by the time src/lib/crypto.ts
 * is evaluated the secret is already baked in, and no later assignment to
 * process.env.SETTINGS_SECRET can change it. Every ciphertext below is
 * therefore keyed to the deterministic "test-settings-secret".
 *
 * decryptJson never throws. Tamper, truncation and malformed input all come
 * back as null, which is what lets ScreenSettings fall back to its defaults.
 * That is asserted with assert.equal(..., null) rather than assert.ok, because
 * assert.ok passes on any non-empty object and would not notice a decrypt that
 * quietly returned the wrong payload.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decryptJson, encryptJson } from "../../src/lib/crypto.ts";

/** Flip the low bit of one byte inside a base64url part of the blob. */
function flipByte(part: string, index = 0): string {
  const bytes = Buffer.from(part, "base64url");
  bytes[index] ^= 0x01;
  return bytes.toString("base64url");
}

function parts(blob: string): [string, string, string] {
  const [iv, tag, data] = blob.split(".");
  return [iv, tag, data];
}

describe("encryptJson / decryptJson round trip", () => {
  const cases: Array<[string, unknown]> = [
    ["a flat object", { university: "Syracuse University", searchRadiusMiles: 5 }],
    [
      "a nested object",
      {
        notify: { newMatches: true, messages: false },
        filters: { price: { min: 400, max: 1200 }, amenities: ["Laundry", "Parking"] },
        priceCeiling: null,
      },
    ],
    ["a unicode object", { name: "José Álvarez", note: "café 日本語 🙂 — ok", emoji: "🏠🔑" }],
    ["an empty object", {}],
  ];

  for (const [what, value] of cases) {
    it(`restores ${what} exactly`, () => {
      const decrypted = decryptJson<unknown>(encryptJson(value));
      assert.deepStrictEqual(decrypted, value);
    });
  }
});

describe("encryptJson is randomised", () => {
  it("gives two different ciphertexts for the same input, and both decrypt", () => {
    const value = { searchRadiusMiles: 5, priceCeiling: 1200 };
    const first = encryptJson(value);
    const second = encryptJson(value);

    // A fresh 12-byte IV per call, so equal plaintexts must not look equal at
    // rest — otherwise two users with identical settings would be visibly
    // identical in the screen_settings table.
    assert.notEqual(first, second);
    assert.notEqual(parts(first)[0], parts(second)[0]);

    assert.deepStrictEqual(decryptJson<unknown>(first), value);
    assert.deepStrictEqual(decryptJson<unknown>(second), value);
  });
});

describe("decryptJson rejects tampering", () => {
  const value = { university: "Syracuse University", priceCeiling: 900 };

  it("returns null when a byte of the ciphertext is flipped", () => {
    const [iv, tag, data] = parts(encryptJson(value));
    assert.equal(decryptJson([iv, tag, flipByte(data)].join(".")), null);
  });

  it("returns null when a byte of the IV is flipped", () => {
    const [iv, tag, data] = parts(encryptJson(value));
    assert.equal(decryptJson([flipByte(iv), tag, data].join(".")), null);
  });

  it("returns null when a byte of the full-length tag is flipped", () => {
    const [iv, tag, data] = parts(encryptJson(value));
    const forged = flipByte(tag);
    // Still a complete 16-byte GCM tag — this is the authentication check
    // failing, not a length check. See the truncation note in
    // docs/testing/domain-unit-tests.md.
    assert.equal(Buffer.from(forged, "base64url").length, 16);
    assert.equal(decryptJson([iv, forged, data].join(".")), null);
  });

  it("returns null for a ciphertext from a different message", () => {
    const [iv, tag] = parts(encryptJson(value));
    const [, , otherData] = parts(encryptJson({ university: "NYU", priceCeiling: 1 }));
    assert.equal(decryptJson([iv, tag, otherData].join(".")), null);
  });
});

describe("decryptJson rejects malformed input", () => {
  it("returns null for null and for the empty string", () => {
    assert.equal(decryptJson(null), null);
    assert.equal(decryptJson(""), null);
  });

  it("returns null when there are too few parts", () => {
    const [iv, tag, data] = parts(encryptJson({ a: 1 }));
    assert.equal(decryptJson("garbage"), null);
    assert.equal(decryptJson(`${iv}.${tag}`), null);
    assert.equal(decryptJson(`${iv}..${data}`), null);
    assert.equal(decryptJson(".."), null);
  });

  it("returns null for text that is not base64url", () => {
    assert.equal(decryptJson("not.a.blob"), null);
    assert.equal(decryptJson("!!!.@@@.###"), null);
    assert.equal(decryptJson("%%%%%%%%%%%%%%%%.????????????????????.****"), null);
  });

  /**
   * Documents today's behaviour, not a rule we endorse: split(".") is
   * destructured into three names, so anything after the third dot is dropped
   * and the blob still decrypts. GCM still authenticates the parts that are
   * used, so this is leniency rather than a forgery path — but a caller
   * checking "is this a well-formed settings blob" cannot rely on decryptJson
   * to say no. Listed in docs/testing/domain-unit-tests.md.
   */
  it("ignores extra trailing parts instead of rejecting them", () => {
    const blob = encryptJson({ a: 1 });
    assert.deepStrictEqual(decryptJson<unknown>(`${blob}.extra`), { a: 1 });
    assert.deepStrictEqual(decryptJson<unknown>(`${blob}.extra.and.more`), { a: 1 });
  });
});

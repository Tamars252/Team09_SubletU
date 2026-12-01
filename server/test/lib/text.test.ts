/**
 * TM09-116: initialsFor — the avatar badge shared by registration and the seed
 * script, so a seeded account and a registered one render identically.
 *
 * No helpers/env.ts here: src/lib/text.ts imports nothing, so there is no
 * config or database to redirect. Following test/lib/http.test.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initialsFor } from "../../src/lib/text.ts";

describe("initialsFor", () => {
  it("takes the first letter of the first two name parts", () => {
    assert.equal(initialsFor("Hannah Host"), "HH");
    assert.equal(initialsFor("Riley Renter"), "RR");
  });

  it("stops at two parts however long the name is", () => {
    assert.equal(initialsFor("Mary Jane Watson Parker"), "MJ");
  });

  it("handles a single word", () => {
    assert.equal(initialsFor("Cher"), "C");
    assert.equal(initialsFor("x"), "X");
  });

  it("returns an empty string for an empty or blank name", () => {
    // filter(Boolean) drops the empty pieces split() produces, so this does
    // not throw on part[0] — the empty-name case is a real one, because the
    // seed script builds initials before any name validation has run.
    assert.equal(initialsFor(""), "");
    assert.equal(initialsFor("   "), "");
    assert.equal(initialsFor("\t\n "), "");
  });

  it("ignores leading, trailing and repeated whitespace", () => {
    assert.equal(initialsFor("  Hannah   Host  "), "HH");
    assert.equal(initialsFor("Hannah\tHost"), "HH");
    assert.equal(initialsFor("Hannah\nHost"), "HH");
    assert.equal(initialsFor(" Cher "), "C");
  });

  it("upper-cases what it finds", () => {
    assert.equal(initialsFor("hannah host"), "HH");
    assert.equal(initialsFor("hANNAH hOST"), "HH");
  });

  it("upper-cases accented and non-Latin letters", () => {
    assert.equal(initialsFor("josé álvarez"), "JÁ");
    assert.equal(initialsFor("Åsa Öberg"), "ÅÖ");
    assert.equal(initialsFor("Ωμέγα Δέλτα"), "ΩΔ");
    // No upper case exists for these scripts, so the letter is passed through.
    assert.equal(initialsFor("日本 語"), "日語");
    assert.equal(initialsFor("Дмитрий Иванов"), "ДИ");
  });

  it("keeps digits and punctuation as they are", () => {
    assert.equal(initialsFor("3M Corp"), "3C");
    assert.equal(initialsFor("'Ola Smith"), "'S");
  });

  /**
   * Today's behaviour, recorded rather than endorsed. `part[0]` indexes UTF-16
   * code units, so a name starting with an astral character (an emoji, or any
   * character above U+FFFF) yields a lone surrogate half instead of the
   * character. It renders as a replacement glyph in the avatar badge. Listed
   * as a suspected bug in docs/testing/domain-unit-tests.md; fixing it means
   * [...part][0], which is a src change and out of scope for this story.
   */
  it("returns a lone surrogate for a name starting with an astral character", () => {
    const initials = initialsFor("🙂 Smith");
    assert.equal(initials.length, 2);
    assert.equal(initials, "\ud83d" + "S");
    assert.notEqual(initials, "🙂S");
  });
});

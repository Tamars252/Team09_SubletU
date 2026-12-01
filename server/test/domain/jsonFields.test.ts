/**
 * TM09-116: JsonFields — the shared reader behind PricingData.fromJSON(),
 * RoomDetails.fromJSON() and PhotoData.fromJSON().
 *
 * The point of the class is that it collects: a caller fixing a malformed
 * payload wants the whole list of what is wrong, not the first problem and
 * then another round trip. So the tests that matter here are the ones that
 * read several bad fields and check that every one of them is reported.
 *
 * No helpers/env.ts: src/domain/jsonFields.ts imports only Data.ts, which has
 * no config or database behind it.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ValidationError } from "../../src/domain/Data.ts";
import { JsonFields } from "../../src/domain/jsonFields.ts";

/** Runs `read` and returns the ValidationError done() threw. */
function problemsFrom(read: () => void): string[] {
  try {
    read();
  } catch (err) {
    assert.ok(err instanceof ValidationError, `expected a ValidationError, got ${String(err)}`);
    return err.problems;
  }
  assert.fail("expected done() to throw");
}

describe("JsonFields reads a well-formed payload", () => {
  it("returns each field and done() stays quiet", () => {
    const f = new JsonFields("Pricing", {
      monthlyRent: 850,
      currency: "USD",
      utilitiesIncluded: true,
    });

    assert.equal(f.number("monthlyRent"), 850);
    assert.equal(f.string("currency"), "USD");
    assert.equal(f.boolean("utilitiesIncluded"), true);
    assert.equal(f.done(), undefined);
  });

  it("accepts the falsy values that are still valid", () => {
    // 0, "" and false are legitimate readings, not absences. A truthiness
    // check in read() would report all three as missing.
    const f = new JsonFields("Pricing", { deposit: 0, note: "", furnished: false });
    assert.equal(f.number("deposit"), 0);
    assert.equal(f.string("note"), "");
    assert.equal(f.boolean("furnished"), false);
    assert.equal(f.done(), undefined);
  });

  it("accepts negative and fractional numbers", () => {
    const f = new JsonFields("Room", { lng: -76.1351, bathrooms: 1.5 });
    assert.equal(f.number("lng"), -76.1351);
    assert.equal(f.number("bathrooms"), 1.5);
    assert.equal(f.done(), undefined);
  });
});

describe("JsonFields collects every problem and throws once", () => {
  it("reports all the missing fields together, in the order they were read", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", {});
      f.number("monthlyRent");
      f.string("currency");
      f.boolean("utilitiesIncluded");
      f.done();
    });

    assert.deepStrictEqual(problems, [
      'Pricing JSON is missing "monthlyRent"',
      'Pricing JSON is missing "currency"',
      'Pricing JSON is missing "utilitiesIncluded"',
    ]);
  });

  it("reports all the wrongly typed fields together", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Room", {
        bedrooms: "two",
        description: 42,
        furnished: "yes",
      });
      f.number("bedrooms");
      f.string("description");
      f.boolean("furnished");
      f.done();
    });

    assert.deepStrictEqual(problems, [
      'Room JSON field "bedrooms" must be a number',
      'Room JSON field "description" must be a string',
      'Room JSON field "furnished" must be a boolean',
    ]);
  });

  it("mixes missing and wrongly typed fields in one list, skipping the good ones", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Photo", { url: "https://example.com/a.jpg", width: "wide" });
      f.string("url");
      f.number("width");
      f.number("height");
      f.boolean("isCover");
      f.done();
    });

    assert.deepStrictEqual(problems, [
      'Photo JSON field "width" must be a number',
      'Photo JSON is missing "height"',
      'Photo JSON is missing "isCover"',
    ]);
  });

  it("joins the problems into the error message", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", {});
      f.number("monthlyRent");
      f.number("deposit");
      f.done();
    });
    assert.equal(
      problems.join("; "),
      'Pricing JSON is missing "monthlyRent"; Pricing JSON is missing "deposit"',
    );
  });

  it("names the thing it was reading, so the caller knows which payload failed", () => {
    for (const what of ["Pricing", "Room", "Photo", "Listing"]) {
      const problems = problemsFrom(() => {
        const f = new JsonFields(what, {});
        f.string("id");
        f.done();
      });
      assert.deepStrictEqual(problems, [`${what} JSON is missing "id"`]);
    }
  });

  it("throws a ValidationError, which the API turns into a 422", () => {
    const f = new JsonFields("Pricing", {});
    f.number("monthlyRent");
    assert.throws(() => f.done(), (err: unknown) => {
      assert.ok(err instanceof ValidationError);
      assert.ok(err instanceof Error);
      assert.equal(err.name, "ValidationError");
      assert.equal(err.problems.length, 1);
      return true;
    });
  });

  it("reports the same field twice if it is read twice", () => {
    // Documents today's behaviour: problems are appended per read, not
    // deduplicated by key.
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", {});
      f.number("monthlyRent");
      f.number("monthlyRent");
      f.done();
    });
    assert.equal(problems.length, 2);
  });
});

describe("JsonFields treats absent and unrepresentable the same", () => {
  it("counts null the same as missing, because JSON.stringify writes both", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", { monthlyRent: null, currency: undefined });
      f.number("monthlyRent");
      f.string("currency");
      f.done();
    });

    assert.deepStrictEqual(problems, [
      'Pricing JSON is missing "monthlyRent"',
      'Pricing JSON is missing "currency"',
    ]);
  });

  it("rejects NaN and Infinity as numbers rather than letting them through", () => {
    // typeof NaN is "number", so Number.isFinite is what catches these. A
    // NaN rent reaching SQLite would store as NULL and break every price
    // filter afterwards.
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", {
        monthlyRent: Number.NaN,
        deposit: Number.POSITIVE_INFINITY,
        fee: Number.NEGATIVE_INFINITY,
      });
      f.number("monthlyRent");
      f.number("deposit");
      f.number("fee");
      f.done();
    });

    assert.deepStrictEqual(problems, [
      'Pricing JSON field "monthlyRent" must be a number',
      'Pricing JSON field "deposit" must be a number',
      'Pricing JSON field "fee" must be a number',
    ]);
  });

  it("does not coerce a numeric string into a number", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Pricing", { monthlyRent: "850" });
      f.number("monthlyRent");
      f.done();
    });
    assert.deepStrictEqual(problems, ['Pricing JSON field "monthlyRent" must be a number']);
  });

  it("does not accept 0 or 1 as a boolean", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Room", { furnished: 1, petsAllowed: 0 });
      f.boolean("furnished");
      f.boolean("petsAllowed");
      f.done();
    });
    assert.deepStrictEqual(problems, [
      'Room JSON field "furnished" must be a boolean',
      'Room JSON field "petsAllowed" must be a boolean',
    ]);
  });

  it("rejects an object or array where a scalar was asked for", () => {
    const problems = problemsFrom(() => {
      const f = new JsonFields("Room", { amenities: ["Laundry"], address: { city: "Syracuse" } });
      f.string("amenities");
      f.string("address");
      f.done();
    });
    assert.deepStrictEqual(problems, [
      'Room JSON field "amenities" must be a string',
      'Room JSON field "address" must be a string',
    ]);
  });
});

describe("JsonFields rejects a payload that is not an object", () => {
  /**
   * This one case throws from the constructor rather than waiting for done():
   * with nothing to read there are no further problems to collect, so there is
   * no list to build.
   */
  it("throws straight away for null, an array or a scalar", () => {
    for (const json of [null, undefined, [], [1, 2], "a string", 42, true]) {
      assert.throws(
        () => new JsonFields("Pricing", json),
        (err: unknown) => {
          assert.ok(err instanceof ValidationError, JSON.stringify(json) ?? "undefined");
          assert.deepStrictEqual(err.problems, ["Pricing JSON must be an object"]);
          return true;
        },
        JSON.stringify(json) ?? "undefined",
      );
    }
  });

  it("accepts a plain object, including an empty one", () => {
    assert.equal(new JsonFields("Pricing", {}).done(), undefined);
    assert.equal(new JsonFields("Pricing", Object.create(null)).done(), undefined);
  });
});

describe("JsonFields fallbacks", () => {
  /**
   * read() hands back a fallback so the remaining fields are still read and
   * reported. The fallback is only safe because done() throws before any
   * caller gets to use the values -- a fromJSON() that forgot to call done()
   * would silently build an object with rent 0. Worth knowing, so it is
   * written down rather than left implicit.
   */
  it("hands back a typed fallback for a bad field so later fields are still read", () => {
    const f = new JsonFields("Pricing", { currency: 42 });
    assert.equal(f.number("monthlyRent"), 0);
    assert.equal(f.string("currency"), "");
    assert.equal(f.boolean("utilitiesIncluded"), false);
    assert.equal(problemsFrom(() => f.done()).length, 3);
  });
});

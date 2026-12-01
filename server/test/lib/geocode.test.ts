/**
 * TM09-116: the pure half of src/lib/geocode.ts.
 *
 * Only haversineMiles, campusAnchor and CAMPUS_ANCHORS are exercised here.
 * geocodeAddress and searchPlaces are deliberately NOT called: they reach the
 * network, and Nominatim's usage policy is one request per second shared by
 * everyone. A unit suite that pings a volunteer-run service is a suite nobody
 * can run in a loop. Those two are covered through the route tests, which pin
 * the geocache first so no request is ever made.
 *
 * helpers/env.ts still has to come first, because importing the module at all
 * evaluates src/db.ts (it prepares the geocache statements at module load).
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CAMPUS_ANCHORS, campusAnchor, haversineMiles } from "../../src/lib/geocode.ts";

const SU = CAMPUS_ANCHORS["Syracuse University"];

describe("haversineMiles", () => {
  it("is zero for a point and itself", () => {
    assert.equal(haversineMiles(SU.lat, SU.lng, SU.lat, SU.lng), 0);
    assert.equal(haversineMiles(0, 0, 0, 0), 0);
    assert.equal(haversineMiles(-33.8688, 151.2093, -33.8688, 151.2093), 0);
  });

  it("is symmetric", () => {
    const cornell = CAMPUS_ANCHORS["Cornell University"];
    const there = haversineMiles(SU.lat, SU.lng, cornell.lat, cornell.lng);
    const back = haversineMiles(cornell.lat, cornell.lng, SU.lat, SU.lng);
    assert.equal(there, back);
  });

  it("matches a known distance: one degree of latitude is 69.09 miles", () => {
    // A degree of latitude is R * pi / 180 by definition, so this checks the
    // constant and the radian conversion together, independent of any
    // reference table.
    assert.ok(
      Math.abs(haversineMiles(0, 0, 1, 0) - 69.094) < 0.01,
      `got ${haversineMiles(0, 0, 1, 0)}`,
    );
  });

  it("matches a known distance: New York to Los Angeles is about 2445 miles", () => {
    const miles = haversineMiles(40.7128, -74.006, 34.0522, -118.2437);
    assert.ok(Math.abs(miles - 2445) < 5, `expected about 2445 miles, got ${miles}`);
  });

  it("puts Cornell about 44 miles from Syracuse", () => {
    const cornell = CAMPUS_ANCHORS["Cornell University"];
    const miles = haversineMiles(SU.lat, SU.lng, cornell.lat, cornell.lng);
    assert.ok(Math.abs(miles - 44) < 1, `expected about 44 miles, got ${miles}`);
  });

  it("grows with separation and never goes past half the globe", () => {
    const near = haversineMiles(SU.lat, SU.lng, SU.lat + 0.01, SU.lng);
    const far = haversineMiles(SU.lat, SU.lng, SU.lat + 1, SU.lng);
    assert.ok(near < far);
    // Antipodal points are the maximum a great-circle distance can reach.
    assert.ok(haversineMiles(0, 0, 0, 180) < 12_500);
  });
});

describe("campusAnchor", () => {
  it("returns the pin for a campus it knows", () => {
    assert.deepStrictEqual(campusAnchor("Cornell University"), CAMPUS_ANCHORS["Cornell University"]);
    assert.deepStrictEqual(campusAnchor("NYU"), CAMPUS_ANCHORS["NYU"]);
  });

  it("falls back to Syracuse for an unknown or missing campus", () => {
    assert.deepStrictEqual(campusAnchor(undefined), SU);
    assert.deepStrictEqual(campusAnchor(""), SU);
    assert.deepStrictEqual(campusAnchor("Hogwarts"), SU);
  });

  it("is case- and whitespace-sensitive, so the caller must send the stored name", () => {
    // Documents today's behaviour: the lookup is an exact key match, so a
    // trimmed or lower-cased name silently becomes Syracuse rather than the
    // campus the user picked.
    assert.deepStrictEqual(campusAnchor("cornell university"), SU);
    assert.deepStrictEqual(campusAnchor(" Cornell University "), SU);
  });
});

describe("CAMPUS_ANCHORS", () => {
  it("includes the home campus", () => {
    assert.deepStrictEqual(SU, { lat: 43.0392, lng: -76.1351 });
  });

  it("gives every campus a plausible continental-US coordinate pair", () => {
    const names = Object.keys(CAMPUS_ANCHORS);
    assert.ok(names.length >= 13, `expected the full campus list, got ${names.length}`);

    for (const [name, point] of Object.entries(CAMPUS_ANCHORS)) {
      assert.deepStrictEqual(Object.keys(point).sort(), ["lat", "lng"], name);
      assert.equal(typeof point.lat, "number", name);
      assert.equal(typeof point.lng, "number", name);
      // A lat/lng swap is the classic coordinate bug, and it shows up as a
      // longitude that could never be in the United States.
      assert.ok(point.lat > 24 && point.lat < 50, `${name} latitude ${point.lat}`);
      assert.ok(point.lng > -125 && point.lng < -66, `${name} longitude ${point.lng}`);
    }
  });

  it("has no two campuses sharing a pin", () => {
    const pins = Object.values(CAMPUS_ANCHORS).map((p) => `${p.lat},${p.lng}`);
    assert.equal(new Set(pins).size, pins.length);
  });
});

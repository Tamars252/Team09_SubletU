/**
 * TM09-116: ScreenSettings — the Data subclass from the class diagram.
 *
 *   ScreenSettings (generalizes Data)
 *     - font : String   - color : String
 *     - width : Pixels  - height : Pixels
 *     + ValidateData() + StoreData() + RetrieveData()
 *     + EncryptData() + DecryptData()
 *
 * helpers/env.ts is imported FIRST: src/db.ts opens the SQLite file at import
 * time and src/lib/crypto.ts derives the settings key at import time, so the
 * throwaway database and the deterministic secret both have to be in
 * process.env before this file's other imports are evaluated.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { db, nowIso } from "../../src/db.ts";
import { encryptJson, newId } from "../../src/lib/crypto.ts";
import { ScreenSettings } from "../../src/domain/ScreenSettings.ts";
import type { SettingsPayload } from "../../src/domain/ScreenSettings.ts";

/**
 * The documented defaults, spelled out rather than imported from the module
 * under test, so that changing DEFAULT_PAYLOAD has to be a deliberate edit
 * here too instead of silently redefining what "default" means.
 */
const DEFAULTS: SettingsPayload = {
  university: "Syracuse University",
  searchRadiusMiles: 5,
  priceCeiling: null,
  notifyNewMatches: true,
  notifyMessages: true,
  notifyPriceDrops: true,
  showOnlyVerifiedHosts: false,
};

/** A ScreenSettings that is valid everywhere except where overridden. */
function settings(
  over: Omit<Partial<ScreenSettings>, "payload"> = {},
  payload: Partial<SettingsPayload> = {},
): ScreenSettings {
  return new ScreenSettings("usr_probe", { ...over, payload: { ...DEFAULTS, ...payload } });
}

function addUser(): string {
  const id = newId("usr");
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, created_at)
     VALUES (?, ?, ?, 'x', ?)`,
  ).run(id, `${id}@syr.edu`, "Sam Settings", nowIso());
  return id;
}

/* ------------------------------------------------------------------ defaults */

describe("ScreenSettings defaults", () => {
  it("fills every display field when nothing is supplied", () => {
    const s = new ScreenSettings("usr_1");
    assert.equal(s.userId, "usr_1");
    assert.equal(s.font, "Inter");
    assert.equal(s.color, "#D4603A");
    assert.equal(s.theme, "light");
    assert.equal(s.width, 430);
    assert.equal(s.height, 932);
  });

  it("fills the whole payload when the payload is empty", () => {
    assert.deepStrictEqual(new ScreenSettings("usr_1").payload, DEFAULTS);
    assert.deepStrictEqual(new ScreenSettings("usr_1", {}).payload, DEFAULTS);
    // The stored-blob route into the same place: a payload that encrypted an
    // empty object still comes back complete.
    assert.deepStrictEqual(ScreenSettings.decryptData(encryptJson({})), DEFAULTS);
  });

  it("keeps the supplied keys and defaults the rest", () => {
    const s = settings({}, { priceCeiling: 1200 });
    assert.equal(s.payload.priceCeiling, 1200);
    assert.equal(s.payload.university, DEFAULTS.university);
    assert.equal(s.payload.notifyMessages, true);
  });

  it("is valid out of the box", () => {
    assert.deepStrictEqual(new ScreenSettings("usr_1").validateData(), []);
  });
});

/* -------------------------------------------------------------- validateData */

describe("ScreenSettings.validateData accepts a valid object", () => {
  it("reports no problems for a fully specified, in-range object", () => {
    const s = settings(
      { font: "Inter", color: "#0A1B2C", theme: "dark", width: 1440, height: 900 },
      { searchRadiusMiles: 25, priceCeiling: 1500 },
    );
    assert.deepStrictEqual(s.validateData(), []);
  });
});

describe("ScreenSettings.validateData rejects each rule at its edges", () => {
  it("color must be #RRGGBB", () => {
    for (const color of ["#D4603A", "#000000", "#ffffff", "#AbCdEf"]) {
      assert.deepStrictEqual(settings({ color }).validateData(), [], color);
    }
    for (const color of ["#FFF", "#FFFFF", "#FFFFFFF", "D4603A", "#GGGGGG", "", "#d4603a "]) {
      assert.deepStrictEqual(
        settings({ color }).validateData(),
        ["Accent color must be a 6-digit hex value like #D4603A"],
        color,
      );
    }
  });

  it("theme must be light, dark or system", () => {
    for (const theme of ["light", "dark", "system"]) {
      assert.deepStrictEqual(settings({ theme }).validateData(), [], theme);
    }
    for (const theme of ["Light", "DARK", "auto", ""]) {
      assert.deepStrictEqual(
        settings({ theme }).validateData(),
        ['Theme must be "light", "dark" or "system"'],
        theme,
      );
    }
  });

  it("font is at most 64 characters", () => {
    assert.deepStrictEqual(settings({ font: "x".repeat(64) }).validateData(), []);
    assert.deepStrictEqual(settings({ font: "x".repeat(65) }).validateData(), [
      "Font name is too long",
    ]);
  });

  it("width is 280 to 3840 px inclusive", () => {
    for (const width of [280, 430, 3840]) {
      assert.deepStrictEqual(settings({ width }).validateData(), [], String(width));
    }
    for (const width of [279, 3841, 0, -1]) {
      assert.deepStrictEqual(
        settings({ width }).validateData(),
        ["Width must be 280–3840 px"],
        String(width),
      );
    }
  });

  it("height is 480 to 2160 px inclusive", () => {
    for (const height of [480, 932, 2160]) {
      assert.deepStrictEqual(settings({ height }).validateData(), [], String(height));
    }
    for (const height of [479, 2161, 0, -1]) {
      assert.deepStrictEqual(
        settings({ height }).validateData(),
        ["Height must be 480–2160 px"],
        String(height),
      );
    }
  });

  it("search radius is greater than 0 and at most 100 miles", () => {
    for (const searchRadiusMiles of [0.1, 1, 5, 100]) {
      assert.deepStrictEqual(
        settings({}, { searchRadiusMiles }).validateData(),
        [],
        String(searchRadiusMiles),
      );
    }
    for (const searchRadiusMiles of [0, -1, 100.1, 101]) {
      assert.deepStrictEqual(
        settings({}, { searchRadiusMiles }).validateData(),
        ["Search radius must be between 0 and 100 miles"],
        String(searchRadiusMiles),
      );
    }
  });

  it("price ceiling is null or greater than $0", () => {
    for (const priceCeiling of [null, 1, 0.01, 10_000]) {
      assert.deepStrictEqual(
        settings({}, { priceCeiling }).validateData(),
        [],
        String(priceCeiling),
      );
    }
    for (const priceCeiling of [0, -1]) {
      assert.deepStrictEqual(
        settings({}, { priceCeiling }).validateData(),
        ["Price ceiling must be greater than $0"],
        String(priceCeiling),
      );
    }
  });

  it("collects every problem at once rather than stopping at the first", () => {
    const s = settings(
      { color: "nope", theme: "auto", font: "x".repeat(65), width: 10, height: 10 },
      { searchRadiusMiles: 0, priceCeiling: 0 },
    );
    assert.deepStrictEqual(s.validateData(), [
      "Accent color must be a 6-digit hex value like #D4603A",
      'Theme must be "light", "dark" or "system"',
      "Font name is too long",
      "Width must be 280–3840 px",
      "Height must be 480–2160 px",
      "Search radius must be between 0 and 100 miles",
      "Price ceiling must be greater than $0",
    ]);
  });
});

/* ------------------------------------------------- EncryptData / DecryptData */

describe("ScreenSettings encryptData / decryptData", () => {
  it("round-trips the payload through the stored blob", () => {
    const payload: SettingsPayload = {
      university: "Boston University",
      searchRadiusMiles: 12.5,
      priceCeiling: 1850,
      notifyNewMatches: false,
      notifyMessages: true,
      notifyPriceDrops: false,
      showOnlyVerifiedHosts: true,
    };
    const blob = settings({}, payload).encryptData();
    assert.deepStrictEqual(ScreenSettings.decryptData(blob), payload);
  });

  it("round-trips a unicode university name", () => {
    const university = "Université de Montréal 🇨🇦";
    const blob = settings({}, { university }).encryptData();
    assert.deepStrictEqual(ScreenSettings.decryptData(blob), { ...DEFAULTS, university });
  });

  /**
   * decryptData does NOT throw and does NOT signal failure. decryptJson
   * answers null for a blob it cannot authenticate, and decryptData spreads
   * that over the defaults — so a tampered, malformed or key-rotated blob is
   * indistinguishable from "this user never saved anything". That is the
   * deliberate trade: preferences are not worth a 500. It also means no test
   * here can catch silent loss of a user's saved settings, which is listed as
   * a limit in docs/testing/domain-unit-tests.md.
   */
  it("returns the defaults for a garbage blob instead of throwing", () => {
    for (const blob of ["garbage", "not.a.blob", "!!!.@@@.###", "", "a.b"]) {
      assert.deepStrictEqual(ScreenSettings.decryptData(blob), DEFAULTS, JSON.stringify(blob));
    }
  });

  it("returns the defaults for a missing blob and for a tampered one", () => {
    assert.deepStrictEqual(ScreenSettings.decryptData(null), DEFAULTS);

    const [iv, tag, data] = settings({}, { priceCeiling: 999 }).encryptData().split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 0x01;
    assert.deepStrictEqual(
      ScreenSettings.decryptData([iv, tag, flipped.toString("base64url")].join(".")),
      DEFAULTS,
    );
  });

  it("fills in a key the stored blob predates", () => {
    // A blob written before priceCeiling existed still loads; the absent key
    // takes its default rather than arriving as undefined.
    const old = encryptJson({ university: "NYU", searchRadiusMiles: 3 });
    assert.deepStrictEqual(ScreenSettings.decryptData(old), {
      ...DEFAULTS,
      university: "NYU",
      searchRadiusMiles: 3,
    });
  });
});

/* --------------------------------------------- StoreData / RetrieveData */

describe("ScreenSettings against the database", () => {
  let userId: string;
  let otherId: string;

  before(() => {
    userId = addUser();
    otherId = addUser();
  });

  it("existsForUser is false and retrieveForUser gives defaults before any save", () => {
    assert.equal(ScreenSettings.existsForUser(otherId), false);
    const loaded = ScreenSettings.retrieveForUser(otherId);
    assert.equal(loaded.font, "Inter");
    assert.deepStrictEqual(loaded.payload, DEFAULTS);
  });

  it("storeData then retrieveForUser returns what was written", () => {
    new ScreenSettings(userId, {
      font: "Georgia",
      color: "#123456",
      theme: "dark",
      width: 1280,
      height: 800,
      payload: { ...DEFAULTS, university: "Cornell University", priceCeiling: 1100 },
    }).storeData();

    assert.equal(ScreenSettings.existsForUser(userId), true);

    const loaded = ScreenSettings.retrieveForUser(userId);
    assert.equal(loaded.font, "Georgia");
    assert.equal(loaded.color, "#123456");
    assert.equal(loaded.theme, "dark");
    assert.equal(loaded.width, 1280);
    assert.equal(loaded.height, 800);
    assert.deepStrictEqual(loaded.payload, {
      ...DEFAULTS,
      university: "Cornell University",
      priceCeiling: 1100,
    });
  });

  it("stores the payload encrypted, not as readable JSON", () => {
    const row = db
      .prepare("SELECT payload_enc FROM screen_settings WHERE user_id = ?")
      .get(userId) as { payload_enc: string };
    assert.equal(row.payload_enc.includes("Cornell"), false);
    assert.equal(row.payload_enc.split(".").length, 3);
  });

  it("a second storeData updates the row instead of inserting a second one", () => {
    new ScreenSettings(userId, {
      theme: "system",
      payload: { ...DEFAULTS, priceCeiling: 700 },
    }).storeData();

    const count = db
      .prepare("SELECT COUNT(*) AS n FROM screen_settings WHERE user_id = ?")
      .get(userId) as { n: number };
    assert.equal(count.n, 1);

    const loaded = ScreenSettings.retrieveForUser(userId);
    assert.equal(loaded.theme, "system");
    assert.equal(loaded.payload.priceCeiling, 700);
    // The upsert replaces every column, so the font saved a moment ago is gone.
    assert.equal(loaded.font, "Inter");
  });

  it("retrieveData() reloads in place and reports whether a row existed", () => {
    const mine = new ScreenSettings(userId);
    assert.equal(mine.retrieveData(), true);
    assert.equal(mine.theme, "system");
    assert.equal(mine.payload.priceCeiling, 700);

    const theirs = new ScreenSettings(otherId);
    assert.equal(theirs.retrieveData(), false);
    assert.deepStrictEqual(theirs.payload, DEFAULTS);
  });

  it("one user's settings do not leak into another's", () => {
    assert.equal(ScreenSettings.retrieveForUser(otherId).payload.priceCeiling, null);
  });

  it("toJSON flattens the payload onto the display fields", () => {
    const json = ScreenSettings.retrieveForUser(userId).toJSON();
    assert.equal(json.theme, "system");
    assert.equal(json.priceCeiling, 700);
    assert.equal(json.university, DEFAULTS.university);
    assert.equal("payload" in json, false);
  });
});

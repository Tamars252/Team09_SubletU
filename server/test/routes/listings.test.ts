/**
 * TM09-120 AC2: the listings routes over HTTP, against a throwaway database.
 *
 * Creating a listing (POST) and its photos have their own files
 * (postListingParity, listingPhotos, emailVerification). This one covers the
 * rest of the lifecycle: searching, reading one, the host's own list,
 * editing, pausing and deleting.
 *
 * Every listing is created through POST /api/listings, so the rows are exactly
 * what the real route writes. The tests share one database, so each search
 * filters on a word only its own listings carry in their title.
 *
 * The test address is put in the geocoder's cache first. Otherwise each POST
 * tries Nominatim, fails (env.ts points it at a dead port), and waits out the
 * geocoder's one-request-a-second throttle: about 25 s for this file.
 */
import "../helpers/env.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { api, seedUser, startTestServer } from "../helpers/http.ts";
import type { TestServer } from "../helpers/http.ts";
import { db, nowIso } from "../../src/db.ts";

let server: TestServer;

const ADDRESS = "910 Ackerman Ave";

before(async () => {
  // The key geocodeAddress() looks up for ADDRESS with the route's default
  // city and state.
  db.prepare(
    `INSERT OR REPLACE INTO geocache (query, lat, lng, display_name, created_at)
     VALUES (?, 43.0336, -76.1243, ?, ?)`,
  ).run(`fwd:${ADDRESS}, Syracuse, NY`.toLowerCase(), `${ADDRESS}, Syracuse, NY`, nowIso());
  server = await startTestServer();
});

after(async () => {
  await server.close();
});

type User = { id: string; token: string };
type Listing = {
  id: string;
  ownerId: string;
  title: string;
  status: string;
  saved?: boolean;
  updatedAt: string;
  pricing: { monthlyRent: number; availableFrom: string; availableTo: string } | null;
  roomDetails: { bedrooms: number; furnished: boolean } | null;
  amenities: string[];
  owner: Record<string, unknown> | null;
  stats?: { saves: number; likes: number; inquiries: number };
};

let wordCount = 0;
/** A word no other test's listings contain, to search on. */
function uniqueWord(): string {
  wordCount += 1;
  return `Qz${wordCount}x${Date.now().toString(36)}`;
}

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "Sunny room on Ackerman",
    address: ADDRESS,
    zip: "13210",
    description: "Bright furnished room two blocks from the quad, shared kitchen.",
    monthlyRent: 575,
    deposit: 575,
    availableFrom: "2027-05-15",
    availableTo: "2027-08-15",
    bedrooms: 1,
    bathrooms: 1,
    maxRoommates: 2,
    ...overrides,
  };
}

/** Creates a listing through the real route and returns it. */
async function create(host: User, overrides: Record<string, unknown> = {}): Promise<Listing> {
  const res = await api(server, "POST", "/api/listings", { token: host.token, body: body(overrides) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.listing as Listing;
}

async function search(query: string, token?: string): Promise<{ total: number; results: Listing[] }> {
  const res = await api(server, "GET", `/api/listings?${query}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { total: number; results: Listing[] };
}

async function searchIds(query: string): Promise<string[]> {
  return (await search(query)).results.map((l) => l.id);
}

function getOne(id: string, token?: string) {
  return api(server, "GET", `/api/listings/${id}`, { token });
}

function patch(user: User, id: string, changes: Record<string, unknown>) {
  return api(server, "PATCH", `/api/listings/${id}`, { token: user.token, body: changes });
}

function remove(user: User, id: string) {
  return api(server, "DELETE", `/api/listings/${id}`, { token: user.token });
}

async function mine(user: User): Promise<Listing[]> {
  const res = await api(server, "GET", "/api/listings/mine", { token: user.token });
  assert.equal(res.status, 200);
  return res.body.results as Listing[];
}

/* ----------------------------------------------------------------- search */

describe("GET /api/listings", () => {
  // Three listings that differ on every filter, shared by this block.
  const word = uniqueWord();
  const ids: Record<"cheap" | "middle" | "pricey", string> = { cheap: "", middle: "", pricey: "" };

  before(async () => {
    const host = seedUser("Search host");
    ids.cheap = (await create(host, {
      title: `${word} cheap studio`, monthlyRent: 500, bedrooms: 1, furnished: true,
      petsAllowed: false, amenities: ["WiFi"],
    })).id;
    ids.middle = (await create(host, {
      title: `${word} family house`, monthlyRent: 900, bedrooms: 3, furnished: false,
      petsAllowed: true, amenities: ["WiFi", "Parking"],
    })).id;
    ids.pricey = (await create(host, {
      title: `${word} downtown loft`, monthlyRent: 1400, bedrooms: 2, furnished: true,
      petsAllowed: true, amenities: [],
    })).id;
  });

  it("needs no sign-in and finds listings by a word in the title", async () => {
    const res = await search(`q=${word}`);
    assert.equal(res.total, 3);
    assert.deepEqual(res.results.map((l) => l.id).sort(), Object.values(ids).sort());
  });

  it("filters by price, bedrooms, furnished, pets and amenities", async () => {
    const cases: Array<[string, string[]]> = [
      ["maxPrice=1000", [ids.cheap, ids.middle]],
      ["minPrice=600&maxPrice=1500", [ids.middle, ids.pricey]],
      ["minBedrooms=2", [ids.middle, ids.pricey]],
      ["furnished=true", [ids.cheap, ids.pricey]],
      ["petsAllowed=true", [ids.middle, ids.pricey]],
      ["amenities=WiFi", [ids.cheap, ids.middle]],
      ["amenities=WiFi,Parking", [ids.middle]],
      ["maxPrice=1000&furnished=true", [ids.cheap]],
    ];
    for (const [filter, expected] of cases) {
      assert.deepEqual((await searchIds(`q=${word}&${filter}`)).sort(), expected.sort(), filter);
    }
  });

  it("sorts by price both ways", async () => {
    assert.deepEqual(await searchIds(`q=${word}&sort=price_asc`), [ids.cheap, ids.middle, ids.pricey]);
    assert.deepEqual(await searchIds(`q=${word}&sort=price_desc`), [ids.pricey, ids.middle, ids.cheap]);
  });

  it("pages with limit and offset, and total counts every match", async () => {
    const page = await search(`q=${word}&sort=price_asc&limit=2&offset=1`);
    assert.equal(page.total, 3);
    assert.deepEqual(page.results.map((l) => l.id), [ids.middle, ids.pricey]);
  });

  it("leaves out paused and removed listings", async () => {
    const host = seedUser("Host");
    const hidden = uniqueWord();
    const paused = await create(host, { title: `${hidden} paused room` });
    const removed = await create(host, { title: `${hidden} removed room` });
    const shown = await create(host, { title: `${hidden} active room` });
    await patch(host, paused.id, { status: "paused" });
    await remove(host, removed.id);

    assert.deepEqual(await searchIds(`q=${hidden}`), [shown.id]);
  });

  it("marks the signed-in renter's saved listings", async () => {
    const renter = seedUser("Renter");
    await api(server, "POST", "/api/saved", { token: renter.token, body: { listingId: ids.middle } });

    const signedIn = await search(`q=${word}`, renter.token);
    const saved = signedIn.results.filter((l) => l.saved).map((l) => l.id);
    assert.deepEqual(saved, [ids.middle]);
    const anonymous = await search(`q=${word}`);
    assert.ok(anonymous.results.every((l) => l.saved === false));
  });

  it("rejects a malformed map box or date instead of returning nothing", async () => {
    assert.equal((await api(server, "GET", "/api/listings?bbox=1,2,3")).status, 400);
    assert.equal((await api(server, "GET", "/api/listings?availableFrom=next-week")).status, 400);
  });
});

/* ---------------------------------------------------------------- one */

describe("GET /api/listings/:id", () => {
  it("returns everything the listing was created with, without sign-in", async () => {
    const host = seedUser("Daniel R.");
    const created = await create(host, { monthlyRent: 650, bedrooms: 2, furnished: true, amenities: ["WiFi"] });

    const res = await getOne(created.id);

    assert.equal(res.status, 200);
    const listing = res.body.listing as Listing;
    assert.equal(listing.id, created.id);
    assert.equal(listing.pricing?.monthlyRent, 650);
    assert.equal(listing.pricing?.availableFrom, "2027-05-15");
    assert.equal(listing.roomDetails?.bedrooms, 2);
    assert.equal(listing.roomDetails?.furnished, true);
    assert.deepEqual(listing.amenities, ["WiFi"]);
    assert.equal(listing.owner?.name, "Daniel R.");
    assert.equal(listing.saved, false);
  });

  it("never shows the host's email (NFR-1.4)", async () => {
    const host = seedUser("Host");
    const created = await create(host);
    const owner = (await getOne(created.id)).body.listing as Listing;
    assert.ok(owner.owner && !("email" in owner.owner));
    assert.ok(!JSON.stringify(owner).includes(`${host.id}@syr.edu`));
  });

  it("is 404 for an unknown or removed listing", async () => {
    const host = seedUser("Host");
    const created = await create(host);
    await remove(host, created.id);

    assert.equal((await getOne("lst_does-not-exist")).status, 404);
    assert.equal((await getOne(created.id)).status, 404);
    assert.equal((await getOne(created.id, host.token)).status, 404, "for its owner too");
  });

  it("still opens a paused listing, with its status, so a saved card keeps working", async () => {
    const host = seedUser("Host");
    const created = await create(host);
    await patch(host, created.id, { status: "paused" });

    const res = await getOne(created.id);
    assert.equal(res.status, 200);
    assert.equal((res.body.listing as Listing).status, "paused");
  });

  it("says whether the signed-in renter saved it", async () => {
    const host = seedUser("Host");
    const renter = seedUser("Renter");
    const created = await create(host);
    await api(server, "POST", "/api/saved", { token: renter.token, body: { listingId: created.id } });

    assert.equal(((await getOne(created.id, renter.token)).body.listing as Listing).saved, true);
  });
});

/* --------------------------------------------------------------- mine */

describe("GET /api/listings/mine", () => {
  it("lists only the host's own listings, in every status", async () => {
    const host = seedUser("Host");
    const other = seedUser("Other host");
    const active = await create(host);
    const paused = await create(host);
    const removed = await create(host);
    await create(other);
    await patch(host, paused.id, { status: "paused" });
    await remove(host, removed.id);

    const results = await mine(host);

    assert.deepEqual(
      results.map((l) => [l.id, l.status]).sort(),
      [
        [active.id, "active"],
        [paused.id, "paused"],
        [removed.id, "removed"],
      ].sort(),
    );
    assert.ok(results.every((l) => l.ownerId === host.id));
  });

  it("counts saves, likes and inquiries for each listing", async () => {
    const host = seedUser("Host");
    const created = await create(host);
    const fans = [seedUser("A"), seedUser("B")];
    for (const fan of fans) {
      await api(server, "POST", "/api/swipes", { token: fan.token, body: { listingId: created.id, direction: "right" } });
    }
    await api(server, "POST", "/api/messages/conversations", {
      token: fans[0].token,
      body: { listingId: created.id, message: "Is it still free?" },
    });

    const [listing] = await mine(host);
    assert.deepEqual(listing.stats, { saves: 2, likes: 2, inquiries: 1 });
  });

  it("requires sign-in", async () => {
    assert.equal((await api(server, "GET", "/api/listings/mine")).status, 401);
  });
});

/* --------------------------------------------------------------- edit */

describe("PATCH /api/listings/:id", () => {
  it("changes only what was sent, and the change is what everyone then reads", async () => {
    const host = seedUser("Host");
    const created = await create(host, { title: "Old title here", monthlyRent: 575 });

    const res = await patch(host, created.id, { title: "New title here", monthlyRent: 610 });

    assert.equal(res.status, 200, JSON.stringify(res.body));
    const listing = (await getOne(created.id)).body.listing as Listing;
    assert.equal(listing.title, "New title here");
    assert.equal(listing.pricing?.monthlyRent, 610);
    assert.equal(listing.pricing?.availableTo, "2027-08-15", "untouched fields stay");
    assert.equal(listing.roomDetails?.bedrooms, 1);
  });

  it("checks each field it is sent the way POST does", async () => {
    const host = seedUser("Host");
    const created = await create(host);

    for (const changes of [{ title: "Abc" }, { monthlyRent: 0 }, { bedrooms: 13 }, { status: "removed" }, { status: "sold" }]) {
      assert.equal((await patch(host, created.id, changes)).status, 400, JSON.stringify(changes));
    }
    const listing = (await getOne(created.id)).body.listing as Listing;
    assert.equal(listing.title, "Sunny room on Ackerman", "nothing was changed");
    assert.equal(listing.status, "active");
  });

  it("rejects an end date before the start date with the listing's own problems", async () => {
    const host = seedUser("Host");
    const created = await create(host);

    const res = await patch(host, created.id, { availableFrom: "2027-09-01", availableTo: "2027-06-01" });

    assert.equal(res.status, 422);
    assert.ok(Array.isArray(res.body.problems) && (res.body.problems as unknown[]).length > 0);
  });

  it("pausing takes a listing out of search and the deck, and reactivating brings it back", async () => {
    const host = seedUser("Host");
    const renter = seedUser("Renter");
    const word = uniqueWord();
    const created = await create(host, { title: `${word} pausable room` });
    const inDeck = async () => {
      const res = await api(server, "GET", "/api/listings/deck?limit=60", { token: renter.token });
      return (res.body.results as Listing[]).some((l) => l.id === created.id);
    };

    assert.equal((await patch(host, created.id, { status: "paused" })).status, 200);
    assert.deepEqual(await searchIds(`q=${word}`), []);
    assert.equal(await inDeck(), false);

    assert.equal((await patch(host, created.id, { status: "active" })).status, 200);
    assert.deepEqual(await searchIds(`q=${word}`), [created.id]);
    assert.equal(await inDeck(), true);
  });

  it("only the owner can edit: 403 for others, 404 for unknown or removed, 401 signed out", async () => {
    const host = seedUser("Host");
    const stranger = seedUser("Stranger");
    const created = await create(host);
    const removed = await create(host);
    await remove(host, removed.id);

    assert.equal((await patch(stranger, created.id, { title: "Hijacked title" })).status, 403);
    assert.equal((await patch(host, "lst_does-not-exist", { title: "Anything here" })).status, 404);
    assert.equal((await patch(host, removed.id, { status: "active" })).status, 404, "removed is final");
    const signedOut = await api(server, "PATCH", `/api/listings/${created.id}`, { body: { title: "Anon title" } });
    assert.equal(signedOut.status, 401);
    assert.equal(((await getOne(created.id)).body.listing as Listing).title, "Sunny room on Ackerman");
  });
});

/* ------------------------------------------------------------- delete */

describe("DELETE /api/listings/:id", () => {
  it("removes the listing everywhere renters look, and keeps the conversation history", async () => {
    const host = seedUser("Host");
    const renter = seedUser("Renter");
    const word = uniqueWord();
    const created = await create(host, { title: `${word} doomed room` });
    await api(server, "POST", "/api/saved", { token: renter.token, body: { listingId: created.id } });
    await api(server, "POST", "/api/messages/conversations", {
      token: renter.token,
      body: { listingId: created.id, message: "Hello!" },
    });

    const res = await remove(host, created.id);

    assert.equal(res.status, 200);
    assert.equal((await getOne(created.id)).status, 404);
    assert.deepEqual(await searchIds(`q=${word}`), []);
    const saved = await api(server, "GET", "/api/saved", { token: renter.token });
    assert.ok(!(saved.body.results as Listing[]).some((l) => l.id === created.id), "gone from Saved");
    const row = db.prepare("SELECT status FROM listings WHERE id = ?").get(created.id) as { status: string };
    assert.equal(row.status, "removed", "a soft delete: the row stays");
    const threads = db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE listing_id = ?").get(created.id) as {
      n: number;
    };
    assert.equal(threads.n, 1, "the conversation survives (ERD.md)");
  });

  it("deleting twice is harmless", async () => {
    const host = seedUser("Host");
    const created = await create(host);
    await remove(host, created.id);
    assert.equal((await remove(host, created.id)).status, 200);
  });

  it("only the owner can delete: 403 for others, 404 for unknown, 401 signed out", async () => {
    const host = seedUser("Host");
    const stranger = seedUser("Stranger");
    const created = await create(host);

    assert.equal((await remove(stranger, created.id)).status, 403);
    assert.equal((await remove(host, "lst_does-not-exist")).status, 404);
    assert.equal((await api(server, "DELETE", `/api/listings/${created.id}`)).status, 401);
    assert.equal((await getOne(created.id)).status, 200, "still there");
  });
});

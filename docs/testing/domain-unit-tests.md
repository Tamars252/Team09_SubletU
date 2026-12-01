# Domain unit tests (TM09-116)

The fast suite: the domain classes from the class diagram and the pure helpers
underneath them. No express app, no migrations, no network.

## Running them

```bash
npm run test:unit        # domain + lib only, from the repo root
npm run test:unit --workspace server   # the same thing, from inside server/
```

```bash
npm test                 # everything: server (all of test/) then web
```

| | `test:unit` | `test` |
|---|---|---|
| Covers | `server/test/domain/**`, `server/test/lib/**` | all of `server/test/**`, then `web/test/**` |
| Starts the express app | no | yes (`test/routes`) |
| Runs migrations end to end | no | yes (`test/data`) |
| Tests | 250 | 393 server + 158 web |
| Typical node duration | ~0.95 s | ~1.9 s server |

`test:unit` is for the loop you run while changing a domain class. It is not a
substitute for `npm test`, and nothing should merge on the strength of it
alone — every route and migration test lives outside it. CI still runs
`npm test`; `test` was deliberately left unchanged by this story.

Each test file runs in its own process. `server/test/helpers/env.ts` gives that
process a throwaway SQLite file under `os.tmpdir()`, so files cannot see each
other's rows and the real `server/data/subletu.db` is never touched.

**Import `../helpers/env.ts` first** in any test whose imports reach `src/db.ts`
or `src/config.ts`. Both read their configuration at module-evaluation time, and
ES modules evaluate in declaration order, so an assignment made after the import
is too late. Tests for modules that import neither (`text.ts`, `rateLimit.ts`,
`http.ts`) leave it out, following `test/lib/http.test.ts`.

## What is covered

| Class / helper | Test file | Tests |
|---|---|---|
| `Data`, `ValidationError` | `server/test/domain/data.test.ts` | 8 |
| `JsonFields` | `server/test/domain/jsonFields.test.ts` | **18** |
| `ListingData` | `server/test/domain/listingData.test.ts` | 23 |
| `ListingManager` | `server/test/domain/listingManager.test.ts` | 20 |
| `ListingManager` photos | `server/test/domain/listingPhotos.test.ts` | 6 |
| `PhotoData` | `server/test/domain/photoData.test.ts` | 24 |
| `PricingData` | `server/test/domain/pricingData.test.ts` | 28 |
| `RoomDetails` | `server/test/domain/roomDetails.test.ts` | 31 |
| `ScreenSettings` | `server/test/domain/screenSettingsDomain.test.ts` | **25** |
| `lib/crypto` — passwords, JWT | `server/test/lib/crypto.test.ts` | 5 |
| `lib/crypto` — `encryptJson` / `decryptJson` | `server/test/lib/encryption.test.ts` | **13** |
| `lib/geocode` — pure functions | `server/test/lib/geocode.test.ts` | **12** |
| `lib/http` | `server/test/lib/http.test.ts` | 4 |
| `lib/rateLimit` | `server/test/lib/rateLimit.test.ts` | **15** |
| `lib/text` | `server/test/lib/text.test.ts` | **9** |
| `lib/verification` | `server/test/lib/verification.test.ts` | 9 |
| | **total** | **250** |

Bold rows are the files this story added: 92 new tests, taking the server suite
from 301 to 393.

`test/lib/geocode.test.ts` covers `haversineMiles`, `campusAnchor` and
`CAMPUS_ANCHORS` only. `geocodeAddress` and `searchPlaces` are never called from
a unit test: they reach Nominatim, whose usage policy is one request per second
shared across every user of the service. They are covered through the route
tests, which pin the geocache first so no request is made.

## What the encryption tests prove

`encryptJson` / `decryptJson` (`server/src/lib/crypto.ts`) are AES-256-GCM over
`JSON.stringify`, and they back `ScreenSettings.EncryptData()` and
`DecryptData()`. The blob is three base64url parts joined by dots:
`iv.tag.ciphertext`, with a 12-byte IV and a 16-byte tag.

`server/test/lib/encryption.test.ts` establishes:

- **Round trip.** Flat, nested, unicode and empty objects come back
  `deepStrictEqual` to what went in.
- **Fresh IV per call.** The same input encrypted twice produces two different
  blobs with different IVs, and both decrypt. Two users with identical settings
  are therefore not visibly identical in the `screen_settings` table.
- **Authentication.** A single flipped byte — in the ciphertext, in the IV, or
  in the full-length 16-byte tag — makes `decryptJson` return `null`. So does a
  ciphertext lifted from a different message.
- **Malformed input.** `null`, `""`, too few parts, and text that is not
  base64url all return `null` rather than throwing.

### Limits — what these tests do not prove

**Failure is indistinguishable from absence.** `decryptJson` returns `null` and
never throws, and `ScreenSettings.decryptData` spreads that `null` over the
defaults. A tampered blob, a blob encrypted under a rotated key, and a user who
never saved settings all produce exactly the same object. The tests assert that
this is what happens; they cannot assert that a user's real settings were not
silently replaced by defaults, because at this layer nothing can tell the
difference. There is no logging or metric on the path, so a key rotation would
quietly reset every user's preferences with nothing to show for it.

**The key is captured once, at module load.**

```ts
const settingsKey = crypto.createHash("sha256").update(config.settingsSecret).digest();
```

This runs when `src/lib/crypto.ts` is first imported. Changing
`process.env.SETTINGS_SECRET` afterwards has no effect, which is why
`helpers/env.ts` must be imported before anything that pulls in crypto. Nothing
is tested about key rotation at runtime, because the module does not support it:
rotating the secret requires a restart, and every blob written under the old
secret decodes to defaults from that point on.

**Truncated GCM tags are a known open issue, tracked in PR #24.** Node accepts
an authentication tag as short as 4 bytes when `authTagLength` is not passed to
`createDecipheriv` — it only emits a deprecation warning (`DEP0182`).
`decryptJson` does not pass `authTagLength`, so a blob whose tag has been cut to
4 bytes still authenticates and still decrypts. That reduces the forgery cost
from 2^128 to about 2^32. **This suite deliberately does not test truncation**,
so that the fix and its test land together in PR #24 rather than one of them
arriving first and contradicting the other. The flipped-tag test asserts the tag
is still 16 bytes long precisely so it cannot be mistaken for coverage of this.

**Everything else is out of scope here.** These are unit tests of two functions.
They say nothing about whether the settings secret is well-chosen, how it is
supplied in production, or whether `screen_settings` rows are reachable by the
right users — that last one is a route-level question.

## Behaviour pinned but not endorsed

Per this story's boundaries, `server/src` was not modified. Where the code does
something surprising, there is a test asserting what it does **today**, with a
comment saying so, rather than a quiet fix:

| Where | Behaviour | Test |
|---|---|---|
| `lib/text.ts` `initialsFor` | A name starting with an astral character (an emoji, anything above U+FFFF) yields half a surrogate pair, because `part[0]` indexes UTF-16 code units. It renders as a replacement glyph in the avatar badge. The fix is `[...part][0]`. | `text.test.ts`, "returns a lone surrogate…" |
| `lib/geocode.ts` `campusAnchor` | The lookup is an exact key match, so `"cornell university"` or a name with surrounding spaces silently falls back to Syracuse instead of the campus the user picked. | `geocode.test.ts`, "is case- and whitespace-sensitive…" |
| `domain/ScreenSettings.ts` `storeData` | Writes without calling `validateData()` first. The route is what validates; the class does not enforce its own rules on the way to the database. | covered implicitly — no test asserts a rejection, because there is none |

`decryptJson` used to be listed here too: a blob with extra trailing parts
(`iv.tag.data.junk`) still decrypted, because `split(".")` was destructured into
three names and the rest dropped. TM09-132 hardened the function — it now checks
the part count and the IV and tag lengths — so the blob is rejected and the test
asserts that instead ("returns null when there are extra trailing parts").

## Timing

Measured on Windows 11, Node v24.13.1, 14 logical cores, via
`npm run test:unit` from the repo root. Wall-clock is the whole command and
includes npm's workspace indirection; node duration is `duration_ms` as the test
runner reports it.

| Run | Wall-clock | Node `duration_ms` |
|---|---|---|
| 1 | 2172 ms | 953.5 ms |
| 2 | 2129 ms | 914.6 ms |
| 3 | 2209 ms | 958.1 ms |
| **median** | **2172 ms** | **953.5 ms** |

Median node duration is **953.5 ms**, inside the 1000 ms budget — but not by
much, and worth understanding before adding files.

**Cold cache costs about 100–200 ms.** The first three runs after the files were
written measured 1153 / 1058 / 1029 ms — a median of 1058 ms, over budget. Three
warm runs immediately after gave 869 / 852 / 840 ms. The numbers in the table
are a warm, settled machine.

**The budget is spent on process startup, not on assertions.** Per-file
durations, each measured alone:

| File | Alone | Tests |
|---|---|---|
| `test/lib/verification.test.ts` | 433.5 ms | 9 |
| `test/domain/listingData.test.ts` | 237.6 ms | 23 |
| `test/lib/crypto.test.ts` | 237.1 ms | 5 |
| `test/domain/listingManager.test.ts` | 236.9 ms | 20 |
| `test/domain/pricingData.test.ts` | 234.7 ms | 28 |
| `test/domain/data.test.ts` | 217.3 ms | 8 |
| `test/domain/roomDetails.test.ts` | 205.3 ms | 31 |
| `test/domain/photoData.test.ts` | 203.8 ms | 24 |
| `test/domain/listingPhotos.test.ts` | 203.6 ms | 6 |
| `test/domain/screenSettingsDomain.test.ts` | 197.0 ms | 25 |
| `test/lib/geocode.test.ts` | 188.2 ms | 12 |
| `test/lib/rateLimit.test.ts` | 138.8 ms | 15 |
| `test/domain/jsonFields.test.ts` | 131.8 ms | 18 |
| `test/lib/encryption.test.ts` | 127.0 ms | 13 |
| `test/lib/http.test.ts` | 119.6 ms | 4 |
| `test/lib/text.test.ts` | 108.2 ms | 9 |

A file with 4 tests costs 120 ms and a file with 31 tests costs 205 ms, because
the floor is node boot plus TypeScript type-stripping plus — for anything that
imports `src/db.ts` — opening SQLite and running every migration. Sixteen files
pay that sixteen times. The assertions themselves total about 15 ms.

The consequence for anyone adding tests: **adding cases to an existing file is
nearly free; adding a new file costs 100–200 ms.** Group new domain tests into
the file for the class they belong to rather than splitting them out.

`test/lib/verification.test.ts` is the outlier at 433 ms, and the reason is
worth knowing because it is the one avoidable cost in the suite: it imports
`seedUser` from `test/helpers/http.ts`, and that module imports `createApp()`.
So the only file in `test:unit` that does not need express pays for loading it
anyway. Measured on this machine:

| Import | Cost |
|---|---|
| `test/helpers/env.ts` | 41 ms |
| `src/db.ts` (open SQLite, run migrations) | 41 ms |
| `src/lib/verification.ts` | 6 ms |
| `test/helpers/http.ts` (pulls in `createApp`) | **224 ms** |

`seedUser` itself needs only `db`, `newId`, `nowIso` and `issueToken` — nothing
from express. Moving it to a helper that does not import `createApp` would take
roughly 220 ms off `test:unit`, about a quarter of the budget. That edit ripples
into the route tests, which this story was told not to touch, so it is written
down here rather than made.

(The 500-code loop in that file looks like the culprit and is not: measured on
its own it costs 0.56 ms.)

### Options if the budget is exceeded later

Measured, not guessed. None of these are applied — the script is the plain one,
and these are the levers if a future story needs them:

| Option | Median node duration | Trade |
|---|---|---|
| as committed | **953.5 ms** | — |
| `--test-concurrency=20` | 990.2 ms | No real gain. 14 cores means the default is already near the useful maximum; on a 4-core CI box this would help, there it measured 1575 ms at concurrency 4. |
| `--experimental-test-isolation=none` | 780.0 ms | Real gain — one process instead of sixteen. But every file then shares one SQLite database and one module registry, so files stop being independent and a future test that assumes an empty table becomes order-dependent. All 250 pass under it today. |

The first thing to reach for is not a flag: it is getting `createApp` out of
`test/lib/verification.test.ts`'s import graph, which is worth about 220 ms —
more than either flag above — and costs no coverage at all.

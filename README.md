# SubletU

A sublet marketplace for students: swipe through listings near campus, save the ones you
like, and message the student who actually lives there.

CIS 453 · Team 09. The domain layer is a class-for-class implementation of the team's
Visual Paradigm class diagram. The [table below](#class-diagram-to-code) maps each class
to its file.

## Requirements

- **Node.js 22.18 or newer.** The server runs its `.ts` files directly, with no build
  step, and Node only does that without a flag from 22.18. It also uses the built-in
  `node:sqlite`. Check with `node --version`. Node 24 works too.
- npm 10 or newer (ships with Node).
- Nothing else: no database server, no API keys, no accounts.

## Quick start

```bash
git clone https://github.com/Tamars252/Team09_SubletU.git
cd Team09_SubletU
npm install
npm run seed
npm run dev
```

Open **<http://localhost:5173>** and sign in with a demo account:

| Account | Password | Use it to |
| --- | --- | --- |
| `demo@syr.edu` | `sublet123` | browse, swipe and save as a renter |
| `amansour@example.edu` | `sublet123` | see the app as a host who owns 3 of the listings (editing them is API-only, see [Known limits](#known-limits)) |

What those commands do:

- `npm install` installs both workspaces (`server/` and `web/`) from the root.
- `npm run seed` creates `server/data/subletu.db`, applies the schema migrations and adds
  10 accounts and 24 listings at real addresses near Syracuse University. It geocodes each
  address with OpenStreetMap at one request per second, so the first run takes about
  25 seconds. Offline, it uses stored coordinates instead; the `lookup failed` lines it
  prints then are expected.
- `npm run dev` starts the API on **:4000** and the web app on **:5173**. Vite forwards
  `/api` and `/uploads` to the API, so the browser only ever talks to one origin.

No `.env` file is needed for local development. Every setting has a working default (see
[Configuration](#configuration)).

### If something goes wrong

| Symptom | Fix |
| --- | --- |
| `Unknown file extension ".ts"` or `No such built-in module: node:sqlite` | Node is older than 22.18. Upgrade it. |
| `EADDRINUSE` on 4000 or 5173 | Another program has the port. Find it with `lsof -i :4000` and stop it. (Changing `PORT` alone breaks the dev proxy, which expects :4000.) |
| Sign-in fails with the demo account | The database was not seeded. Run `npm run seed`. |
| The data is in a strange state | `npm run db:reset` deletes the database and seeds a fresh one. |

## Scripts

All run from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | API on :4000 and web app on :5173, both reloading on change |
| `npm run seed` | Seed an empty database. `npm run seed -- --force` wipes and re-seeds |
| `npm run db:migrate` | Apply pending schema migrations and report what ran |
| `npm run db:reset` | Delete the database and build a fresh seeded one. Refuses in production |
| `npm test` | Server and web test suites (`node:test`, no extra framework) |
| `npm run test:unit` | Only the server's domain and lib tests, for a fast loop |
| `npm run test:e2e` | End-to-end suite in Chromium (Playwright). Needs ports 4000 and 5173 free |
| `npm run typecheck:e2e` | `tsc` over the end-to-end suite |
| `npm run typecheck` | `tsc --noEmit` in both workspaces |
| `npm run build` | Production bundle of the web app into `web/dist` |
| `npm start` | API only. Also serves `web/dist` on :4000 if it has been built |
| `npm run validate:sample` | Check `server/seed-data/sample-listings.json` against its rules |
| `npm run docs:sample` | Regenerate `docs/sample-listings.md` from that file |

To run the production build locally: `npm run build && npm start`, then open
<http://localhost:4000>.

## Architecture

```text
Team09_SubletU/
├── server/                  Express + SQLite API, TypeScript run directly by Node
│   ├── src/domain/          the class-diagram classes (see the table below)
│   ├── src/routes/          one file per resource: auth, listings, swipes, saved, messages…
│   ├── src/lib/             crypto, geocoding, HTTP helpers, rate limiting
│   ├── src/migrations.ts    versioned schema, applied on startup
│   ├── seed-data/           the sample listings
│   └── test/                server tests
├── web/                     React + Vite front end, TypeScript
│   ├── src/screens/         one component per screen
│   ├── src/components/      shared UI, including AppShell and the bottom nav
│   ├── src/lib/             each screen's logic, kept free of React so it can be tested
│   ├── src/api/             the typed client every screen goes through
│   └── test/                web tests
├── e2e/                     Playwright journeys: sign-up, sign-in and its guards, browse and save, posting
├── docs/                    requirements, API contract, ERD, ADRs, usability findings
├── classDiagram.vpp         Visual Paradigm model: the class diagram
├── UseCase.vpp              Visual Paradigm model: use cases and CRC cards
├── Class Diagram1.pdf       PDF export of the class diagram
└── CONTRIBUTING.md          setup, branching, commits and pull requests
```

A request goes **browser → Vite dev server → Express route → domain class → SQLite**.
Routes stay thin: they parse the request and call the domain layer, which owns validation
and persistence. Listing work goes through `ListingManager`, so its validation and
geocoding rules live in one place. The database is a single file opened with
`node:sqlite`, so there is no native module to compile.

The reasoning behind these choices is in [ADR-001](docs/adr-001-stack.md) (the stack) and
[ADR-002](docs/adr-002-rewrite.md) (rewriting the prototype).

## Class diagram to code

Every class in `classDiagram.vpp` (Class Diagram1), and where it lives.
`server/test/docs/readme.test.ts` fails if a class is added to the model without a row
here, or if a file below goes missing.

| Class | Code | Operations in the code |
| --- | --- | --- |
| `Data` | [server/src/domain/Data.ts](server/src/domain/Data.ts) | Abstract class: `validateData()`, `storeData()`, `retrieveData()` |
| `ListingData` | [server/src/domain/ListingData.ts](server/src/domain/ListingData.ts) | `validateData()`, `storeData()`, `retrieveData()`, `sortData()`, `filterData()` |
| `PhotoData` | [server/src/domain/PhotoData.ts](server/src/domain/PhotoData.ts), [web/src/lib/compressPhoto.ts](web/src/lib/compressPhoto.ts) | `validateData()`, `storeData()`, `retrieveData()`. `CompressPhoto()` is split: the browser downscales to a 1600 px long edge (`compressPhoto()`), and the server enforces `MAX_PHOTO_BYTES` (`PhotoData.decodeDataUrl()`) |
| `PricingData` | [server/src/domain/PricingData.ts](server/src/domain/PricingData.ts) | `validateData()`, `storeData()`, `retrieveData()` |
| `RoomDetails` | [server/src/domain/RoomDetails.ts](server/src/domain/RoomDetails.ts) | `validateData()`, `storeData()`, `retrieveData()` |
| `ScreenSettings` | [server/src/domain/ScreenSettings.ts](server/src/domain/ScreenSettings.ts) | `validateData()`, `storeData()`, `retrieveData()`, `encryptData()`, `decryptData()`. The private preferences are AES-256-GCM encrypted in `screen_settings.payload_enc` |
| `ListingManager` | [server/src/domain/ListingManager.ts](server/src/domain/ListingManager.ts) | `validateListing()`, `submitListing()`, `retrieveListing()`, `updateListing()`, `deleteListing()`; `operationStatus` records the last outcome |
| `Screen` | [web/src/components/AppShell.tsx](web/src/components/AppShell.tsx), [web/src/App.tsx](web/src/App.tsx) | Each screen is a React component. `screenTitle` is the shell's header; `ShowScreen()` and `DismissScreen()` are routing (the routes in `App.tsx`, the links in `BottomNav.tsx`). `LoadSettings()` is not wired up yet: `GET /api/settings` exists, but no screen reads it |
| `PostListingScreen` | [web/src/screens/Post.tsx](web/src/screens/Post.tsx), [web/src/lib/postListing.ts](web/src/lib/postListing.ts) | `InitializeScreen()` is the empty draft (`EMPTY_DRAFT`); `DisplayScreen()` is the component's render; `ValidateInput()` is `validateDraft()`; `UploadPhotos()` is `addPhotos()`; `SetPricingAvailability()` and `SpecifyRoomDetails()` are the "Price and dates" and "The room" sections; `SubmitListing()` is `onSubmit()`, which posts to `ListingManager.submitListing()` |

### Relationships

- **Generalization.** `ListingData`, `PhotoData`, `PricingData` and `RoomDetails` each
  `extends Data`. `PostListingScreen` specializes `Screen` as one of the screens rendered
  inside the shell.
- **Composition.** `ListingData` holds a `PricingData`, a `RoomDetails` and its
  `PhotoData`s, and validation cascades: `ListingData.validateData()` collects the
  problems from each part's own `validateData()`.
- **Dependencies.** `PostListingScreen` → `ListingManager` (through
  `POST /api/listings`), and `ListingManager` → `ListingData`.

### Where the code and the model differ

- `ScreenSettings extends Data` in the code. The model gives it the same three operations
  but no generalization arrow from `Data`.
- In the model, the `ScreenSettings` attribute meant to be `width : Pixels` is named
  `width Pixels`: the colon is missing, so the type became part of the name.
- The tables carry columns the diagram does not show yet, such as `pricing.deposit`,
  `room_details.furnished`, `room_details.private_bath` and `listings.lat`/`lng`. See
  [ERD.md](docs/ERD.md).

## Visual Paradigm models

| File | What is in it |
| --- | --- |
| `classDiagram.vpp` | Class Diagram1: the nine classes in the table above. The source of truth for the class table |
| `UseCase.vpp` | Use Case Diagram1, CRC Card Diagram SubletU, the Document1 report, and a copy of Class Diagram1 with the same nine classes |
| `Class Diagram1.pdf` | A PDF export of Class Diagram1, for reading without Visual Paradigm |

Open the `.vpp` files with Visual Paradigm (the free Community Edition opens them).

Working with them:

- They are binary files (SQLite databases inside), so git cannot merge two people's edits.
  Agree on who is editing a model, then commit and push it before anyone else opens it.
- Visual Paradigm writes `*.vpp.bak` backups next to the file. Those are gitignored; only
  the `.vpp` itself is committed.
- After changing classes, export the PDF again and update the table above. The README
  test fails until every class in the model has a row.

## API

All routes are under `/api` and exchange JSON. Signed-in routes take
`Authorization: Bearer <token>`. The full request and response shapes, error codes and
filter parameters are in **[docs/api-contract.md](docs/api-contract.md)**.

| Area | Routes |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/verify`, `POST /auth/verify/resend`, `POST /auth/login`, `GET /auth/me`, `PATCH /auth/me`, `POST /auth/password`, `POST /auth/password/forgot`, `POST /auth/password/reset` |
| Microsoft sign-in | `GET /auth/sso/config`, `GET /auth/sso/start`, `GET /auth/sso/callback`, `POST /auth/sso/exchange` |
| Listings | `GET /listings`, `GET /listings/deck`, `GET /listings/mine`, `GET /listings/:id`, `POST /listings`, `PATCH /listings/:id`, `DELETE /listings/:id`, `POST /listings/:id/photos`, `DELETE /listings/:id/photos/:photoId` |
| Swipes | `POST /swipes`, `POST /swipes/undo`, `DELETE /swipes`, `GET /swipes/stats` |
| Saved | `GET /saved`, `POST /saved`, `DELETE /saved/:listingId` |
| Messages | `POST /messages/conversations`, `GET /messages/conversations`, `GET /messages/conversations/:id/messages`, `POST /messages/conversations/:id/messages`, `POST /messages/conversations/:id/archive`, `GET /messages/unread-count` |
| Other | `POST /reports`, `GET /reports/reasons`, `GET` and `PUT /settings`, `GET /geo/search`, `GET /geo/campuses`, `GET /reference`, `GET /health` |

## Configuration

To change a setting, copy `server/.env.example` to `server/.env` and edit it.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated origins allowed to call the API |
| `JWT_SECRET` | development placeholder | Signs session tokens |
| `JWT_TTL_HOURS` | `720` | How long a session lasts |
| `SETTINGS_SECRET` | development placeholder | Encrypts `ScreenSettings` preferences at rest |
| `DATABASE_FILE` | `./data/subletu.db` | The SQLite file, relative to `server/` |
| `UPLOAD_DIR` | `./uploads` | Where listing photos are written |
| `MAX_PHOTO_BYTES` | `6291456` (6 MB) | Largest photo the server accepts |
| `NOMINATIM_URL` | OpenStreetMap's public server | Geocoder |
| `NOMINATIM_USER_AGENT` | project string | Required by Nominatim's usage policy |
| `APP_URL` | `http://localhost:5173` | Where the web app is served. Microsoft sign-in returns there, and password-reset emails link to it |
| `SSO_DEV_MODE` | `true`, except in production | Skips Microsoft and signs in any allowed address, for local work ([SSO-SETUP.md](docs/SSO-SETUP.md)) |
| `SSO_ALLOWED_DOMAINS` | `syr.edu` | Comma-separated email domains Microsoft sign-in accepts |
| `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` | empty | The Microsoft Entra app registration for real sign-in |
| `MS_REDIRECT_URI` | `APP_URL` + `/api/auth/sso/callback` | Must match the redirect URI in the app registration |

With `NODE_ENV=production`, the server refuses to start while either secret still has
its development default, while `SSO_DEV_MODE` is on, or without the three `MS_` values.
It also has no way to send email there yet (see [Known limits](#known-limits)).

## Tests

```bash
npm run typecheck && npm test
```

The server and web suites use Node's built-in test runner, so there is no test framework
to install. Server tests run each file against its own throwaway database
(`server/test/helpers/env.ts`) and drive the real Express app over a socket. Web tests
cover the logic in `web/src/lib/` and `web/src/auth/`.

The end-to-end suite drives the real app in Chromium with Playwright. Download the
browser once with `npx playwright install chromium`, stop `npm run dev`, then:

```bash
npm run typecheck:e2e && npm run test:e2e
```

CI runs all of it on every pull request (see [CI](#ci)). More in
[domain-unit-tests.md](docs/testing/domain-unit-tests.md) and
[e2e.md](docs/testing/e2e.md).

## CI

`.github/workflows/ci.yml` runs four jobs on `ubuntu-latest`, on every push to `main` and
every pull request into it: **typecheck**, **test**, **build** and **e2e**. Each starts
from a clean `npm ci`. A new push to a pull request cancels the run still in flight, so
only the latest commit's result counts.

The **e2e** job caches the Chromium download, keyed on `package-lock.json`, so the browser
is only fetched when the pinned `@playwright/test` version moves. It runs
`npm run typecheck:e2e` and then `npm run test:e2e` with `CI=true`, which turns on
`forbidOnly` — a stray `test.only` fails the build instead of silently skipping the rest.
Because nothing passes `--project`, the suite runs at both viewports. When the job fails
it uploads the Playwright HTML report as an artifact and keeps it for seven days; that
report is the only way to see which viewport broke and what the page looked like when it
did.

## Documentation

| Document | What it covers |
| --- | --- |
| [requirements.md](docs/requirements.md) | Functional and non-functional requirements, with priorities |
| [personas.md](docs/personas.md) | The problem and the two student personas |
| [api-contract.md](docs/api-contract.md) | Every endpoint's request and response |
| [database-schema.md](docs/database-schema.md) | Tables, columns, migrations |
| [ERD.md](docs/ERD.md) | The data model and the soft-delete decision |
| [domain-value-objects.md](docs/domain-value-objects.md) | `PricingData`, `RoomDetails` and `PhotoData` |
| [adr-001-stack.md](docs/adr-001-stack.md), [adr-002-rewrite.md](docs/adr-002-rewrite.md) | Architecture decisions |
| [usability-findings.md](docs/usability-findings.md) | What prototype testing found, and what changed because of it |
| [style-guide.md](docs/style-guide.md) | Colours, type and components |
| [auth-screens.md](docs/auth-screens.md), [saved-screen.md](docs/saved-screen.md) | Notes on individual screens |
| [email-verification.md](docs/email-verification.md), [password-reset.md](docs/password-reset.md) | How the six-digit code and the reset link work, and their limits |
| [SSO-SETUP.md](docs/SSO-SETUP.md) | Microsoft sign-in: dev mode and the Entra app registration |
| [domain-unit-tests.md](docs/testing/domain-unit-tests.md), [e2e.md](docs/testing/e2e.md) | The test suites: what they cover and how to run them |
| [sample-listings.md](docs/sample-listings.md) | The seed data, generated by `npm run docs:sample` |
| [jira-setup.md](docs/jira-setup.md) | How the Jira board and its evidence rule work |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup, branching, commit messages and pull requests |

## Known limits

What SubletU does not do yet, or does only in development. Each item says where the gap
is, so whoever picks it up knows where to start.

### Not built yet

- **No listing detail screen, and hosts cannot manage their listings in the app.** The API
  has `GET /listings/:id`, `GET /listings/mine`, `PATCH` and `DELETE /listings/:id`, and
  the web client wraps them (`listing()`, `myListings()`, `updateListing()` and
  `deleteListing()` in `web/src/api/client.ts`), but no screen calls them. A host can post
  a listing; editing or removing it means calling the API.
- **Reports are stored but never reviewed.** `POST /reports` saves each one with status
  `open`, and nothing in the app or the API lists or resolves them.
- **Host ratings are seed data, and nothing shows them.** The API returns each host's
  `rating` and `reviewCount` from the seed, but there is no way to leave a review and no
  screen displays them.
- **No account deletion.** There is no endpoint for it. Adding one needs its own
  soft-delete decision, because deleting a user cascades to their listings and to the
  reports against them ([ERD.md](docs/ERD.md)).
- **Display settings are never used.** `GET` and `PUT /settings` work, and
  `ScreenSettings` encrypts them, but no screen reads or saves them (the `LoadSettings()`
  gap in the class table).
- **Messages are not live.** The Messages tab badge checks for unread messages every
  20 seconds (`web/src/components/AppShell.tsx`), but an open conversation loads once: a
  reply appears only after leaving it and coming back.

### Development only, for now

- **No email in production.** No mail transport is installed. In development each email
  is printed to the server's console; with `NODE_ENV=production`, `sendMail()` refuses
  (`server/src/lib/mailer.ts`). So in production a new password account never gets its
  verification code and cannot post or message, and "Forgot your password?" sends
  nothing. Microsoft accounts are not affected: signing in verifies them. The fix is to
  install a real sender with `setMailTransport()` at startup.
- **Production needs a Microsoft app registration.** The server will not start in
  production with `SSO_DEV_MODE` on or without the three `MS_` values
  ([SSO-SETUP.md](docs/SSO-SETUP.md)).
- **One server process, one disk.** The database is a single SQLite file, photos are
  written to `UPLOAD_DIR` on the local disk, and the rate limits, Microsoft sign-in
  hand-offs and the reset-email cooldown live in memory (`server/src/lib/rateLimit.ts`,
  `sso.ts` and `passwordReset.ts`). A second instance would share none of them, a host
  whose disk is wiped on restart loses the data, and any restart resets the rate limits.
- **OpenStreetMap's free servers.** Addresses are geocoded by the public Nominatim server
  (one request a second, by its usage policy) and map tiles come from
  `tile.openstreetmap.org` (`server/src/lib/geocode.ts`, `web/src/lib/map.ts`). That suits
  a class project, but both usage policies rule out real traffic, so a deployment needs
  its own servers or a paid provider.

### Security trade-offs

- **The session token is kept in `localStorage`** (`web/src/api/client.ts`), where any
  script on the page can read it, so a cross-site scripting bug would expose it. Signing
  out only forgets the token in that browser. It stays valid for its 30 days
  (`JWT_TTL_HOURS`) unless the password is changed or reset, which ends every session of
  that account.
- **The password blocklist is built in.** It rejects 128 common passwords and predictable
  patterns (`server/src/lib/passwordPolicy.ts`), but does not check passwords against
  lists from real breaches.

### Scale and rough edges

- **`GET /listings` loads every match, then pages in memory**
  (`server/src/routes/listings.ts`). That is instant with 24 listings, and would slow down
  with thousands.
- **Search treats `%` and `_` as wildcards.** The search text goes into a SQL `LIKE`
  unescaped (`ListingData.filterData()`), so a search containing either matches too much.
- **The end-to-end tests run in desktop Chromium only** (`playwright.config.ts`). Safari,
  Firefox and phone browsers are not tested automatically.

## Contributing

Work on a branch named for the Jira story, commit as `TM09-123: what changed`, run
`npm run typecheck && npm test`, and open a pull request into `main`. The full guide,
covering setup, branch names, commit messages, review and merging, is
**[CONTRIBUTING.md](CONTRIBUTING.md)**.

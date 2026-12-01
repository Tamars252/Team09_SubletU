# End-to-end tests (TM09-141)

Playwright drives the real web app against the real API, in Chromium. These
are the journeys a student actually takes — browse, save, post, sign in — and
they exist to catch the breakages that unit tests cannot see, where the two
halves of the app stop agreeing with each other.

The unit suites are untouched. `npm test` and `npm run typecheck` still run
server + web only; the e2e suite has its own two scripts and is not a
workspace.

## Running it

```bash
npm run test:e2e        # the whole suite
npm run typecheck:e2e   # tsc -p e2e, strict, no emit

npx playwright test e2e/post-listing.spec.ts   # one spec
npx playwright test --headed                   # watch it happen
npx playwright test --ui                       # pick and step through
```

Ports **4000** and **5173** must be free. Playwright starts both servers
itself and refuses to reuse one that is already running (see below), so stop
`npm run dev` first.

After a run:

```bash
npx playwright show-report        # the HTML report
npx playwright show-trace test-results/<test>/trace.zip
```

A trace is kept only for a failing test (`trace: "retain-on-failure"`). It
holds a DOM snapshot, the network log and the console for every step, which is
the fastest way to read a failure you cannot reproduce locally.

`playwright-report/`, `test-results/`, `blob-report/` and `e2e/.auth/` are all
gitignored.

## What gets started

`playwright.config.ts` declares two `webServer` entries. Both have
`reuseExistingServer: false` — reusing a running dev server would point the
suite at `server/data/subletu.db`, which is the one thing it must never touch.

| | command | ready when | timeout |
|---|---|---|---|
| API | `npm run seed --workspace server -- --force && npm run start --workspace server` | `GET http://localhost:4000/api/health` | 120s |
| Web | `npm run dev --workspace web` | `http://localhost:5173` | 60s |

The API is started with an environment that makes the run hermetic (AC2):

| variable | value | why |
|---|---|---|
| `PORT` | `4000` | what Vite's dev proxy forwards `/api` to |
| `DATABASE_FILE` | `<os.tmpdir()>/subletu-e2e/e2e.db` | a scratch database, re-seeded every run; `server/data/subletu.db` is never opened |
| `UPLOAD_DIR` | `<os.tmpdir()>/subletu-e2e/uploads` | keeps uploads out of the repo |
| `NOMINATIM_URL` | `http://127.0.0.1:9/never-called` | port 9 is *discard*; nothing listens, so no request leaves the machine |
| `SSO_DEV_MODE` | `true` | the seam the sign-in fixture uses — no Azure tenant needed |
| `JWT_SECRET` | `e2e-jwt` | fixed, so tokens are reproducible |
| `SETTINGS_SECRET` | `e2e-settings` | fixed |
| `APP_URL` | `http://localhost:5173` | where SSO redirects land |
| `CORS_ORIGIN` | `http://localhost:5173` | the dev web origin |

Because the geocoder points at a closed port, every address resolves to
`null`. Nothing in the suite asserts on `lat`/`lng`.

`--force` wipes and re-seeds, so each run starts from the same 24 listings and
the same demo account (`demo@syr.edu` / `sublet123`, verified, owning no
listings — so its deck is all 24 and its saved list is empty).

## Signing in

`e2e/auth.setup.ts` runs as its own project, before the browser project, which
depends on it. It signs in once through the server's dev-mode SSO:

1. `GET /api/auth/sso/start?email=demo%40syr.edu` with `maxRedirects: 0` →
   **302**, and the `Location` header carries `/sso/complete?code=…`.
2. `POST /api/auth/sso/exchange` with that code → **200** and a session token.
   Handoff codes are single-use and live 60 seconds, so this happens once.
3. The token is written to `e2e/.auth/demo.json` as a `storageState`.

The web app keeps its session in `localStorage` under `subletu.token`, not in
a cookie, so the state file is an `origins` entry rather than a cookie jar.

This is a real token from the real issuing path — dev mode only replaces the
trip to Microsoft, not the domain allowlist, the handoff or the exchange.

Specs that need to be signed out opt back out:

```ts
test.use({ storageState: { cookies: [], origins: [] } });
```

## The specs

| spec | journey | AC |
|---|---|---|
| `browse-save.spec.ts` | Save the top card from the deck, find it on Saved, remove it again | AC4 |
| `post-listing.spec.ts` | Fill the post form, get a 201, read the listing back publicly by id | AC5 |
| `guards.spec.ts` | `/saved` bounces a signed-out visitor to `/signin` and returns them after sign-in; an unverified session gets the verify gate instead of the post form | AC6 |
| `sso.spec.ts` | Microsoft sign-in lands on the deck; a non-`syr.edu` address is refused with `sso_error=domain` — covers **TM09-132** | AC7 |
| `register.spec.ts` | Sign-up refuses a short password, a mismatched confirmation and a blocklisted password, each without a request; a valid one reaches `/verify` — covers **TM09-135** | AC8 |

### Conventions

- Selectors are `getByLabel`, `getByRole` or an existing `data-testid`. No CSS
  paths into the layout, no nth-child.
- Assertions are on titles, emails and messages — never on ids or
  coordinates, which say nothing about what a student sees.
- No fixed waits. Where a click causes a request, the spec waits for that
  response (`page.waitForResponse`); everything else is a web-first assertion
  that retries on its own.
- Negative password cases assert that `POST /api/auth/register` was never
  sent, which is the whole point of the browser having a copy of the policy.

## Known limits

- **The seed costs ~26s of the ~37s run.** `seed.ts` geocodes all 24 sample
  addresses, and `lib/geocode.ts` throttles to one call every 1.1s to respect
  Nominatim's usage policy — including calls that are going to fail. With the
  geocoder pointed at a dead port the failures are instant but the 1.1s wait
  before each one is not, so 24 addresses ≈ 26s. It is paid once per run, not
  once per test.
- **`signupLimiter` allows 5 registrations per hour per IP.** The suite creates
  exactly two accounts per run — one in `guards.spec.ts`, one in
  `register.spec.ts`. The server restarts each run and the limiter is
  in-memory, so the window starts empty; adding a third signup leaves little
  headroom for a re-run.
- **Post moved into the top bar** (PR #33), so it is not in the bottom nav.
  Specs navigate to `/post` by URL rather than depending on that layout.
- **`correct-horse-battery-staple` is on the blocklist.** It is in
  `COMMON_PASSWORDS` verbatim, and `formsOf()` strips trailing digits and
  symbols before the lookup, so `correct-horse-battery-staple-42` is refused
  too. Fixtures that need a valid password use
  `lantern-rhubarb-glacier-27`.
- **Single worker, no retries.** The suite shares one API process, one SQLite
  file and one per-IP rate limiter, so parallel workers would make each spec's
  view of that state depend on the others. `retries: 0` is deliberate: a retry
  would hide the flake this story exists to rule out.

## Measured runtimes

Three consecutive local runs, Windows 11, Node 24.13.1, Chromium 1255,
11 tests, 1 worker, 0 retries, 0 flaky:

| run | Playwright | wall clock |
|---|---|---|
| 1 | 36.1s | 37s |
| 2 | 36.0s | 37s |
| 3 | 37.2s | 39s |

Roughly 26s of each is the seed; the 11 tests themselves total under 7s.

## CI

`.github/workflows/ci.yml` gains an `e2e` job alongside `typecheck`, `test`
and `build` — those three are unchanged. It runs on `ubuntu-latest` with Node
24 and `npm ci`, then:

1. `actions/cache@v4` restores `~/.cache/ms-playwright`, keyed on
   `hashFiles('package-lock.json')` — so the ~130MB browser is only downloaded
   when the pinned `@playwright/test` version moves.
2. `npx playwright install --with-deps chromium`. Kept unconditional: the
   cache restores the browser but not the system libraries it needs, and the
   step is a no-op when both are present.
3. `npm run typecheck:e2e`.
4. `npm run test:e2e` with `CI: true`, which turns on `forbidOnly` — a stray
   `test.only` fails the build instead of silently skipping the rest.
5. On failure only, `actions/upload-artifact@v4` keeps `playwright-report/`
   for 7 days.

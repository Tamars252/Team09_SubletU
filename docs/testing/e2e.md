# End-to-end tests (TM09-141, TM09-150)

Playwright drives the real web app against the real API, at two viewports:
a desktop browser and a phone. These are the journeys a student actually
takes — browse, save, post, sign in — and they exist to catch the breakages
that unit tests cannot see, where the two halves of the app stop agreeing
with each other.

The unit suites are untouched. `npm test` and `npm run typecheck` still run
server + web only; the e2e suite has its own scripts and is not a workspace.

## Running it

```bash
npm run test:e2e           # both viewports — 21 tests
npm run test:e2e:desktop   # chromium only — 11 tests
npm run test:e2e:mobile    # mobile-chrome only — 11 tests
npm run typecheck:e2e      # tsc -p e2e, strict, no emit

npx playwright test e2e/post-listing.spec.ts   # one spec, both projects
npx playwright test --headed                   # watch it happen
npx playwright test --ui                       # pick and step through
```

The two per-viewport scripts are just `--project=` shorthands, so each still
pulls in the `setup` project it depends on — which is why each reports 11
tests, not 10.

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
the fastest way to read a failure you cannot reproduce locally. The report
names the project, so a failure that belongs to one viewport is obvious from
the title.

`playwright-report/`, `test-results/`, `blob-report/` and `e2e/.auth/` are all
gitignored.

## Projects

`playwright.config.ts` declares three projects. Every spec runs once per
browser project, so one spec file is two tests.

| project | device preset | viewport | runs | depends on |
|---|---|---|---|---|
| `setup` | — | — | `e2e/auth.setup.ts` only | — |
| `chromium` | `Desktop Chrome` | 1280 × 720, mouse, no touch | all 5 specs | `setup` |
| `mobile-chrome` | `Pixel 7` | 412 × 839, touch, mobile UA, 2.625× DPR | all 5 specs | `setup` |

Those two widths sit on opposite sides of the app's only breakpoint — 1280 is
above `min-width: 900px`, 412 is below — so between them the suite exercises
both the framed desktop layout and the bare phone one.

Both browser projects start from the same `storageState` file that `setup`
writes, so neither signs in for itself and the suite registers no extra
accounts for the second viewport.

Mobile is the viewport that matters most here: the app is a phone-shaped
shell, and `Pixel 7` is the preset closest to the device the team designed
for. Desktop stays because it is what everyone develops against, and because
`theme.css` has one width breakpoint that only fires there (see below).

## What gets started

`playwright.config.ts` declares two `webServer` entries. Both have
`reuseExistingServer: false` — reusing a running dev server would point the
suite at `server/data/subletu.db`, which is the one thing it must never touch.
They are started once per run and shared by both browser projects.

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

`e2e/auth.setup.ts` runs as its own project, before both browser projects,
which depend on it. It signs in once per run — not once per viewport —
through the server's dev-mode SSO:

1. `GET /api/auth/sso/start?email=demo%40syr.edu` with `maxRedirects: 0` →
   **302**, and the `Location` header carries `/sso/complete?code=…`.
2. `POST /api/auth/sso/exchange` with that code → **200** and a session token.
   Handoff codes are single-use and live 60 seconds, so this happens once.
3. The token is written to `e2e/.auth/demo.json` as a `storageState`.

The web app keeps its session in `localStorage` under `subletu.token`, not in
a cookie, so the state file is an `origins` entry rather than a cookie jar.
`localStorage` is per-origin, not per-device, so the same file replays
cleanly into both viewports.

This is a real token from the real issuing path — dev mode only replaces the
trip to Microsoft, not the domain allowlist, the handoff or the exchange.

Specs that need to be signed out opt back out:

```ts
test.use({ storageState: { cookies: [], origins: [] } });
```

## The specs

Five spec files, 10 tests, each running in both browser projects — 20, plus
the one `setup` test, is the 21 a full run reports.

| spec | tests | journey | AC |
|---|---|---|---|
| `browse-save.spec.ts` | 1 | Save the top card from the deck, find it on Saved, remove it again | AC4 |
| `post-listing.spec.ts` | 1 | Fill the post form, get a 201, read the listing back publicly by id | AC5 |
| `guards.spec.ts` | 2 | `/saved` bounces a signed-out visitor to `/signin` and returns them after sign-in; an unverified session gets the verify gate instead of the post form | AC6 |
| `sso.spec.ts` | 2 | Microsoft sign-in lands on the deck; a non-`syr.edu` address is refused with `sso_error=domain` — covers **TM09-132** | AC7 |
| `register.spec.ts` | 4 | Sign-up refuses a short password, a mismatched confirmation and a blocklisted password, each without a request; a valid one reaches `/verify` — covers **TM09-135** | AC8 |

### Conventions

- Selectors are `getByLabel`, `getByRole` or an existing `data-testid`. No CSS
  paths into the layout, no nth-child. This is also what lets one spec serve
  both viewports: nothing in a spec knows how wide the window is.
- Assertions are on titles, emails and messages — never on ids or
  coordinates, which say nothing about what a student sees.
- No fixed waits. Where a click causes a request, the spec waits for that
  response (`page.waitForResponse`); everything else is a web-first assertion
  that retries on its own.
- Negative password cases assert that `POST /api/auth/register` was never
  sent, which is the whole point of the browser having a copy of the policy.

## Measured runtimes

Three consecutive local runs of each script, Windows 11, Node 24.13.1,
Chromium 1255, 1 worker, 0 retries, 0 flaky, 0 failures:

| script | project(s) | tests | run 1 | run 2 | run 3 |
|---|---|---|---|---|---|
| `npm run test:e2e:desktop` | `chromium` | 11 | 45.8s | 36.3s | 41.0s |
| `npm run test:e2e:mobile` | `mobile-chrome` | 11 | 39.2s | 37.5s | 38.0s |
| `npm run test:e2e` | both | 21 | 45.7s | 46.3s | 43.8s |

The second viewport is nearly free. Roughly 26s of every run is the seed,
which is paid once no matter how many projects follow it; the tests
themselves total ~12s for desktop alone, ~9s for mobile alone and ~15s for
both. That is why running both costs a few seconds more than running one,
not twice as long.

## Desktop-only failure investigation

A failure was reported against the desktop project only. It does not
reproduce at `dafa99fda7cebc220a7efa28567330850aa2e715` (`origin/main`).

**What was run,** at that commit, on a clean checkout:

| run | result |
|---|---|
| `npm run test:e2e:desktop` ×3 | 11 passed, 11 passed, 11 passed |
| `npm run test:e2e:mobile` ×3 | 11 passed, 11 passed, 11 passed |
| `npm run test:e2e` ×3 | 21 passed, 21 passed, 21 passed |

Nine runs, 129 tests, no failures and no flakes — including three runs of the
desktop project on its own, which is the configuration the report named.

**CI agrees.** The e2e job for PR #39 ran both projects headless on
`ubuntu-latest` and passed:
<https://github.com/Tamars252/Team09_SubletU/actions/runs/48085670192>. A real
desktop-only failure would have shown there too, since CI runs the same
`npm run test:e2e` with no `--project` filter.

**There is very little width-dependent behaviour to fail.** `theme.css` has
exactly one `min-width` breakpoint — `@media (min-width: 900px)` at
`web/src/styles/theme.css:109` — and all it does is restyle `.app`: a capped
height, a top margin, a border radius, a shadow and a border, plus a
background on `body` behind it. It is the desktop picture-frame around the
phone-shaped shell. No element appears, disappears, moves or changes role
across that line, so no selector or assertion in the suite can depend on
which side of it the viewport sits.

Closed as **not reproducible**. If it resurfaces, attach the run's
`playwright-report/` — CI uploads it on failure (see below) — rather than
re-reporting from memory; the trace names the project and shows the DOM at
the failing step, which is the only way to tell a real desktop difference
from a timing artefact.

## Known limits

- **The seed costs ~26s of the ~40s run.** `seed.ts` geocodes all 24 sample
  addresses, and `lib/geocode.ts` throttles to one call every 1.1s to respect
  Nominatim's usage policy — including calls that are going to fail. With the
  geocoder pointed at a dead port the failures are instant but the 1.1s wait
  before each one is not, so 24 addresses ≈ 26s. It is paid once per run, not
  once per test and not once per project.
- **`signupLimiter` allows 5 registrations per hour per IP**
  (`server/src/routes/auth.ts:60`). `guards.spec.ts` and `register.spec.ts`
  each register exactly one account, and both run in both projects, so a full
  run spends **4 of the 5**. The server restarts each run and the limiter is
  in-memory, so the window starts empty — but there is now only one
  registration of headroom. **Adding a third browser project, or another
  registering spec, will hit `429`.** Either would need the limit raised, the
  limiter made configurable for e2e, or those two specs pinned to a single
  project.
- **Post moved into the top bar** (PR #33), so it is not in the bottom nav.
  Specs navigate to `/post` by URL rather than depending on that layout.
- **`correct-horse-battery-staple` is on the blocklist.** It is in
  `COMMON_PASSWORDS` verbatim, and `formsOf()` strips trailing digits and
  symbols before the lookup, so `correct-horse-battery-staple-42` is refused
  too. Fixtures that need a valid password use
  `lantern-rhubarb-glacier-27`.
- **Single worker, no retries.** The suite shares one API process, one SQLite
  file and one per-IP rate limiter, so parallel workers would make each spec's
  view of that state depend on the others — and with two projects there are
  now twice as many specs contending for it. `retries: 0` is deliberate: a
  retry would hide the flake this story exists to rule out.
- **Mobile means viewport, not device.** `Pixel 7` gives Chromium a phone
  viewport, touch support, a mobile user agent and a 2.625× DPR. It is not a
  real phone, a real network or a real touch screen, so it will not catch
  anything that depends on actual hardware.

## CI

`.github/workflows/ci.yml` runs an `e2e` job alongside `typecheck`, `test`
and `build`. **Both projects run on every pull request into `main` and every
push to `main`** — the triggers are `push: branches: [main]`
(`.github/workflows/ci.yml:4-5`) and `pull_request: branches: [main]`
(`.github/workflows/ci.yml:6-7`), and the job itself is
`.github/workflows/ci.yml:53-83`.

Nothing in CI selects a viewport: the step is a bare `npm run test:e2e`
(`.github/workflows/ci.yml:73`), with no `--project` flag, so Playwright runs
every project in the config. Adding a project to `playwright.config.ts` is
all it takes for CI to start running it — the two per-viewport scripts are
for local work only.

The job runs on `ubuntu-latest` with Node 24 and `npm ci`, then:

1. `actions/cache@v4` restores `~/.cache/ms-playwright`, keyed on
   `hashFiles('package-lock.json')` — so the ~130MB browser is only downloaded
   when the pinned `@playwright/test` version moves
   (`.github/workflows/ci.yml:65-68`).
2. `npx playwright install --with-deps chromium`
   (`.github/workflows/ci.yml:71`). One browser binary covers both projects:
   `mobile-chrome` is the same Chromium with a Pixel 7 device preset, not a
   separate download. Kept unconditional because the cache restores the
   browser but not the system libraries it needs, and the step is a no-op
   when both are present.
3. `npm run typecheck:e2e` (`.github/workflows/ci.yml:72`).
4. `npm run test:e2e` with `CI: true` (`.github/workflows/ci.yml:73-75`),
   which turns on `forbidOnly` — a stray `test.only` fails the build instead
   of silently skipping the rest.
5. **On failure only**, `actions/upload-artifact@v4` uploads
   `playwright-report/` as the `playwright-report` artifact and keeps it for
   7 days (`.github/workflows/ci.yml:78-83`). The report covers the whole run,
   so it shows which viewport failed and which passed — download it from the
   run's summary page rather than guessing from the log.

A new push to a PR cancels the in-flight run
(`.github/workflows/ci.yml:10-12`), so only the latest commit's e2e result
counts.

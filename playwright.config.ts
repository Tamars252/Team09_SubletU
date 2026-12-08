import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * TM09-141: the end-to-end suite.
 *
 * The run is hermetic on purpose (AC2). Playwright starts both halves of the
 * app itself, pointed at a scratch database under the OS temp directory, so a
 * run never reads or writes `server/data/subletu.db` and a developer's own
 * data survives. The geocoder is aimed at a closed port, so no request leaves
 * the machine: addresses come back unresolved and the specs assert on titles
 * and emails rather than coordinates.
 *
 * Nothing here runs at import time beyond building those paths, so
 * `tsc -p e2e` can typecheck the file without starting a server.
 */

/** Scratch state for one run. Re-seeded by the webServer command below. */
const E2E_DIR = path.join(os.tmpdir(), "subletu-e2e");

export default defineConfig({
  testDir: "e2e",
  // One worker, in order: the suite shares a single API process and a single
  // SQLite file, and the sign-up limiter is per-IP. Parallel workers would
  // make each spec's view of that state depend on the others.
  workers: 1,
  fullyParallel: false,
  // A retry would hide exactly the flake this story is meant to rule out.
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      // Re-seeded every run, so the deck, the demo account and the saved list
      // all start from a known state.
      command: "npm run seed --workspace server -- --force && npm run start --workspace server",
      url: "http://localhost:4000/api/health",
      // The seed geocodes each of the 24 sample addresses, and geocode.ts
      // waits 1.1s before every call — including the ones that fail against a
      // dead Nominatim — so seeding alone costs ~27s.
      timeout: 120_000,
      // Never reuse: a server already running would hold the developer's own
      // database, which is the one thing this suite must not touch.
      reuseExistingServer: false,
      env: {
        PORT: "4000",
        DATABASE_FILE: path.join(E2E_DIR, "e2e.db"),
        UPLOAD_DIR: path.join(E2E_DIR, "uploads"),
        // Port 9 is "discard"; nothing listens, so every lookup fails fast and
        // locally. Listings post with lat/lng null.
        NOMINATIM_URL: "http://127.0.0.1:9/never-called",
        SSO_DEV_MODE: "true",
        JWT_SECRET: "e2e-jwt",
        SETTINGS_SECRET: "e2e-settings",
        APP_URL: "http://localhost:5173",
        CORS_ORIGIN: "http://localhost:5173",
      },
    },
    {
      command: "npm run dev --workspace web",
      url: "http://localhost:5173",
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
  projects: [
    // Signs in once through the SSO dev-mode seam and writes the storage state
    // the browser project starts from.
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/demo.json" },
      dependencies: ["setup"],
    },
    // TM09-150 AC2: the same specs on a phone-sized viewport.
    {
      name: "mobile-chrome",
      use: { ...devices["Pixel 7"], storageState: "e2e/.auth/demo.json" },
      dependencies: ["setup"],
    },
  ],
});

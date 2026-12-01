import fs from "node:fs/promises";
import path from "node:path";
import { expect, test as setup } from "@playwright/test";

/**
 * TM09-141 (AC3): sign the demo student in once, through the SSO dev-mode
 * seam, and leave the session where the browser project can pick it up.
 *
 * Signing in through the UI in every spec would spend a page load and a form
 * submission on something none of them are testing. The server's dev-mode SSO
 * (TM09-132, config.sso.devMode) skips Microsoft and signs in whatever
 * allowed-domain address it is handed, which gives us a real token issued by
 * the real code path — not a hand-forged one.
 *
 * The web app keeps its session as a localStorage item, not a cookie (see
 * web/src/api/client.ts), so the storage state is written as an origin entry
 * rather than a cookie jar.
 */

/** Where client.ts reads and writes the session token. */
const TOKEN_KEY = "subletu.token";
const WEB_ORIGIN = "http://localhost:5173";
const STATE_FILE = path.join("e2e", ".auth", "demo.json");

setup("sign in as the demo student", async ({ request }) => {
  // maxRedirects: 0 so we can read the handoff code out of the Location
  // header instead of following it into the web app.
  const start = await request.get(
    "/api/auth/sso/start?email=demo%40syr.edu",
    { maxRedirects: 0 },
  );
  expect(start.status()).toBe(302);

  const location = start.headers()["location"] ?? "";
  // Shape: <APP_URL>/sso/complete?code=…  — a failure comes back as
  // /signin?sso_error=…, so assert the happy path explicitly.
  const code = new URL(location, WEB_ORIGIN).searchParams.get("code");
  expect(location, `expected a /sso/complete redirect, got ${location}`).toContain("/sso/complete");
  expect(code, "no handoff code in the redirect").toBeTruthy();

  // Handoff codes are single use and live 60s (lib/sso.ts), so this runs once
  // per run and the token — not the code — is what gets stored.
  const exchange = await request.post("/api/auth/sso/exchange", { data: { code } });
  expect(exchange.status()).toBe(200);
  const { token } = (await exchange.json()) as { token?: string };
  expect(token, "exchange returned no token").toBeTruthy();

  await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
  await fs.writeFile(
    STATE_FILE,
    JSON.stringify(
      {
        cookies: [],
        origins: [{ origin: WEB_ORIGIN, localStorage: [{ name: TOKEN_KEY, value: token }] }],
      },
      null,
      2,
    ),
  );
});

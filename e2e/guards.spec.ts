import { expect, test } from "@playwright/test";

/**
 * TM09-141 (AC6): the two gates in front of the app.
 *
 *   1. ProtectedRoute (TM09-148) — no session, so /saved bounces to sign-in,
 *      and signing in lands back on /saved rather than the home deck.
 *   2. RequireVerified (TM09-138) — a session, but an unverified one, so /post
 *      shows the way to verify instead of the form.
 *
 * Both start signed out: the stored state from auth.setup.ts is dropped here.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Long enough for the 15-character minimum and not on the blocklist in
 * server/src/lib/passwordPolicy.ts. Worth saying out loud: the obvious
 * "correct-horse-battery-staple" is *in* that blocklist, and the policy strips
 * trailing digits before it checks, so suffixing it does not get past.
 */
const GOOD_PASSWORD = "lantern-rhubarb-glacier-27";

test("sends a signed-out visitor to sign-in and back to where they were going", async ({ page }) => {
  await page.goto("/saved");
  await expect(page).toHaveURL(/\/signin$/);

  // The seeded demo account. Sign-in never applies the 15-character policy —
  // an account made under the old 8-character rule must still get in — so the
  // seed password is accepted here even though it would be refused on signup.
  await page.getByLabel("Email").fill("demo@syr.edu");
  await page.getByLabel("Password", { exact: true }).fill("sublet123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  // Not "/" — the guard put the intended path in location.state and returnTo()
  // brought it back. Landing on the home deck would mean that was lost.
  await expect(page).toHaveURL(/\/saved$/);
});

test("shows an unverified account the verify gate instead of the post form", async ({
  page,
  request,
}) => {
  // Registered through the API rather than the form: this spec is about what
  // the gate does with an unverified session, not about the signup screen.
  // One of at most two registrations per run — signupLimiter allows 5/hour/IP.
  const email = `e2e-unverified-${Date.now()}@example.edu`;
  const registered = await request.post("/api/auth/register", {
    data: { name: "E2E Unverified", email, password: GOOD_PASSWORD },
  });
  expect(registered.status()).toBe(201);
  const { token, user } = (await registered.json()) as {
    token: string;
    user: { verified: boolean };
  };
  expect(token).toBeTruthy();
  // Nobody starts verified, and a non-.edu address can never become verified.
  expect(user.verified).toBe(false);

  // Seed the session before the app boots, so AuthContext restores it on the
  // first paint instead of the guard seeing a signed-out visitor first.
  await page.addInitScript((value) => {
    window.localStorage.setItem("subletu.token", value);
  }, token);

  await page.goto("/post");
  await expect(page.getByRole("heading", { name: "Verify your school email" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Verify my email" })).toBeVisible();
  // The form itself must not be reachable behind the gate.
  await expect(page.getByTestId("post-form")).toHaveCount(0);
});

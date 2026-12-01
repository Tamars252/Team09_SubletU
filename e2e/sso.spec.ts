import { expect, test } from "@playwright/test";

/**
 * TM09-141 (AC7), covering TM09-132: Microsoft sign-in, through the browser.
 *
 * The suite runs with SSO_DEV_MODE=true, so /api/auth/sso/start signs in the
 * address the page hands it instead of redirecting to Microsoft. That stands
 * in for the tenant, but everything after it is the real thing: the same
 * domain allowlist, the same one-time handoff code, the same exchange, and the
 * same error code coming back in the URL.
 *
 * Both tests start signed out — the whole point is the sign-in.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("signs a Syracuse address in through Microsoft", async ({ page }) => {
  await page.goto("/signin");

  // In dev mode the button carries whatever is in the email box, so it has to
  // be filled before the click — ssoStartUrl() reads it at render time.
  await page.getByLabel("Email").fill("demo@syr.edu");
  await page.getByRole("link", { name: "Sign in with Microsoft" }).click();

  // start → /sso/complete?code=… → exchange → home. Landing on the deck is
  // what says the session actually took.
  await expect(page).toHaveURL("http://localhost:5173/");
  await expect(page.getByTestId("deck")).toBeVisible();
});

test("turns away an address outside the allowed domain", async ({ page }) => {
  await page.goto("/signin");

  await page.getByLabel("Email").fill("someone@example.edu");
  await page.getByRole("link", { name: "Sign in with Microsoft" }).click();

  // assertAllowedDomain() refuses it server-side and redirects back with a
  // fixed code — nothing from the request is echoed into the page.
  await expect(page).toHaveURL(/sso_error=domain/);
  await expect(page.getByRole("alert")).toContainText(
    "Only Syracuse University accounts can sign in this way.",
  );
  // And it must not have signed anybody in on the way.
  await expect(page.getByTestId("deck")).toHaveCount(0);
});

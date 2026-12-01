import { expect, test } from "@playwright/test";

/**
 * TM09-141 (AC5): posting a listing, and the listing still being there
 * afterwards.
 *
 * The form (TM09-98) is only half the story — the half that matters is that
 * what it created is a real, publicly readable listing. So the spec reads the
 * new listing back through the API as an anonymous caller and checks the title
 * it typed comes back.
 *
 * No photo is attached: compressPhoto() needs a real image decode, which is a
 * separate concern from whether a listing persists.
 */

/** YYYY-MM-DD, `days` from today — the format the date inputs want. */
function isoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

test("posts a listing and serves it back publicly", async ({ page, request }) => {
  // Unique per run, so a re-run never collides with a listing left behind and
  // the title assertion cannot pass by accident.
  const title = `E2E listing ${Date.now()}`;

  // Post lives in the top bar (PR #33) rather than the bottom nav, so the
  // spec navigates by URL instead of depending on that layout.
  await page.goto("/post");
  await expect(page.getByTestId("post-form")).toBeVisible();

  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Street address").fill("742 Ostrom Ave");
  await page.getByLabel("City").fill("Syracuse");
  await page.getByLabel("State").fill("NY");
  await page.getByLabel("ZIP").fill("13210");
  await page
    .getByLabel("Description")
    .fill("Bright single room two blocks from campus, on the bus route, quiet housemates.");
  await page.getByLabel("Monthly rent ($)").fill("850");
  await page.getByLabel("Deposit ($)").fill("0");
  // 30 days out so the window is comfortably in the future either side of midnight.
  await page.getByLabel("Available from").fill(isoDate(30));
  await page.getByLabel("Available to").fill(isoDate(210));
  await page.getByLabel("Bedrooms").fill("1");
  await page.getByLabel("Bathrooms").fill("1");
  await page.getByLabel("Roommates").fill("0");

  const created = page.waitForResponse(
    (res) => res.url().includes("/api/listings") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Post listing" }).click();

  const response = await created;
  expect(response.status()).toBe(201);
  const { listing } = (await response.json()) as { listing: { id: string } };
  expect(listing.id).toBeTruthy();

  const done = page.getByTestId("post-done");
  await expect(done).toBeVisible();
  await expect(done).toContainText("Your listing is live");
  await expect(done).toContainText(title);

  // Read it back unauthenticated — the session lives in localStorage, so this
  // request carries no credentials. GET /api/listings/:id is public, and this
  // is what proves the listing was persisted rather than just echoed back.
  const fetched = await request.get(`/api/listings/${listing.id}`);
  expect(fetched.status()).toBe(200);
  const body = (await fetched.json()) as { listing: { title: string; lat: number | null } };
  expect(body.listing.title).toBe(title);
  // lat/lng are deliberately not asserted: the e2e geocoder points at a closed
  // port, so every address resolves to null. See playwright.config.ts.
});

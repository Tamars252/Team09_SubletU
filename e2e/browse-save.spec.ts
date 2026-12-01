import { expect, test } from "@playwright/test";

/**
 * TM09-141 (AC4): browse → save → remove.
 *
 * The journey crosses three stories: the swipe deck writes the saved row
 * (TM09-149), the Saved screen reads it back (TM09-101) and its unsave button
 * takes it away again. The point of doing it end to end is that those three
 * agree about the same listing.
 *
 * The listing is identified by its title throughout — never by id — so the
 * assertions describe what a student sees.
 */

test("saves the top card, finds it in Saved, then removes it", async ({ page }) => {
  await page.goto("/");

  const topCard = page.getByTestId("card-top");
  await expect(topCard).toBeVisible();
  const title = (await topCard.locator("h2.swipe-title").innerText()).trim();
  expect(title, "the deck handed us a card with no title").not.toBe("");

  // The deck is 24 cards for the demo account, which owns no listings, and
  // Saved starts empty — so this title cannot already be there.
  await expect(page.getByRole("button", { name: "Remove from saved" })).toHaveCount(0);

  // The card animates out before the swipe is sent, so wait for the request
  // the click causes rather than for the animation.
  const swipe = page.waitForResponse(
    (res) => res.url().includes("/api/swipes") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // 201: the swipe row is created, and a right swipe writes the saved row with it.
  const swiped = await swipe;
  expect(swiped.status()).toBe(201);
  expect((await swiped.json()).saved).toBe(true);

  await page.goto("/saved");
  // The Saved card has no testid of its own, so this goes through the text and
  // the button's accessible name — both of which carry the title.
  await expect(page.getByText(title, { exact: true })).toBeVisible();

  const remove = page.getByRole("button", { name: `Remove ${title} from saved` });
  await expect(remove).toBeVisible();
  await remove.click();

  // The unsave is optimistic and rolls back on failure, so "gone" is the real
  // assertion that the DELETE succeeded.
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Remove ${title} from saved` })).toHaveCount(0);
});

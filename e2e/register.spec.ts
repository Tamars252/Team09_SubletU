import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * TM09-141 (AC8), covering TM09-135: the sign-up form's password rules.
 *
 * Each refusal has to happen in the browser, before anything is sent — the
 * policy in web/src/auth/passwordPolicy.ts is a copy of the server's, kept
 * honest by a parity test, and the point of having it is that a bad password
 * costs no round trip. So every negative case asserts both the message and
 * that POST /api/auth/register was never called.
 *
 * Only one account is actually created here. Together with guards.spec.ts
 * that is two per run, inside signupLimiter's 5 per hour per IP (the server
 * restarts each run, so the window starts empty).
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** Counts the register calls a case causes, so "never sent" is assertable. */
function countRegisterCalls(page: Page): () => number {
  let calls = 0;
  page.on("request", (req) => {
    if (req.url().includes("/api/auth/register") && req.method() === "POST") calls += 1;
  });
  return () => calls;
}

async function fillForm(
  page: Page,
  fields: { name: string; email: string; password: string; confirm: string },
) {
  await page.getByLabel("Name").fill(fields.name);
  await page.getByLabel("Email").fill(fields.email);
  await page.getByLabel("Password", { exact: true }).fill(fields.password);
  await page.getByLabel("Confirm password").fill(fields.confirm);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/register");
});

test("refuses a password under the 15-character minimum", async ({ page }) => {
  const registerCalls = countRegisterCalls(page);
  await fillForm(page, {
    name: "E2E Short",
    email: "e2e-short@example.edu",
    password: "short-pass",
    confirm: "short-pass",
  });
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByText("Use at least 15 characters.")).toBeVisible();
  expect(registerCalls(), "a refused password must never reach the server").toBe(0);
});

test("refuses a confirmation that does not match", async ({ page }) => {
  const registerCalls = countRegisterCalls(page);
  // Both are long enough and acceptable on their own: the confirm error is
  // only reported once the password itself passes, so a short password here
  // would light up the wrong field.
  await fillForm(page, {
    name: "E2E Mismatch",
    email: "e2e-mismatch@example.edu",
    password: "mismatch-pass-alpha-one",
    confirm: "mismatch-pass-alpha-two",
  });
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByText("Passwords do not match.")).toBeVisible();
  expect(registerCalls(), "a refused password must never reach the server").toBe(0);
});

test("refuses a password on the common-password blocklist", async ({ page }) => {
  const registerCalls = countRegisterCalls(page);
  // COMMON_PASSWORDS in server/src/lib/passwordPolicy.ts holds this verbatim,
  // at 25 characters — long enough to clear the length rule, so the blocklist
  // is the only thing that can refuse it.
  await fillForm(page, {
    name: "E2E Common",
    email: "e2e-common@example.edu",
    password: "correcthorsebatterystaple",
    confirm: "correcthorsebatterystaple",
  });
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(
    page.getByText("That password is too common or too easy to guess."),
  ).toBeVisible();
  expect(registerCalls(), "a refused password must never reach the server").toBe(0);
});

test("creates the account and sends them to verify", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.edu`;
  await fillForm(page, {
    name: "E2E Register",
    email,
    // Not on the blocklist and not built from the name or email, both of
    // which the policy also refuses.
    password: "lantern-rhubarb-glacier-27",
    confirm: "lantern-rhubarb-glacier-27",
  });

  const registered = page.waitForResponse(
    (res) => res.url().includes("/api/auth/register") && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create account" }).click();
  expect((await registered).status()).toBe(201);

  // Nobody starts verified, so registration ends on the code screen.
  await expect(page).toHaveURL(/\/verify$/);
});

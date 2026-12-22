/**
 * Journeys that have already left, on the page. The test feed's dates are past, so the API says
 * all of them have (tests/already-left.test.ts covers how it knows); here some answers are changed.
 */
import { expect, searchUrl, test } from "./fixtures.js";

const search = searchUrl({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:30", arriveBy: "1" });
const options = (page: import("@playwright/test").Page) => page.locator("#results").getByRole("option");

test("marks a journey that has left and selects the first one that hasn't", async ({ page }) => {
  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.journeys[1].left = false;
    await route.fulfill({ response, json: body });
  });
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).nth(0).getByText("Already left")).toBeVisible();
  await expect(options(page).nth(1).getByText("Already left")).toHaveCount(0);
  await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Leave now instead" })).toBeHidden();
});

test("says it once when all have left, and leaves now instead, by keyboard", async ({ page }) => {
  await page.goto(search);
  await expect(page.getByText("All of these have already left.")).toBeVisible();
  await expect(options(page).getByText("Already left")).toHaveCount(0);
  await expect(options(page).nth(0)).toHaveAttribute("aria-selected", "true");

  await page.getByLabel("From", { exact: true }).fill("Bravo"); // typed since, not searched
  await page.getByRole("button", { name: "Leave now instead" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Leave at" })).toBeChecked();
  await expect(page.getByText("All of these have already left.")).toBeHidden();
  const query = new URL(page.url()).searchParams;
  expect([query.get("from"), query.get("to"), query.has("arriveBy")]).toEqual(["Alpha", "Delta, Náměstí", false]);
  expect(query.get("date")).toBe(await page.getByLabel("Date").inputValue());
  expect(query.get("date")).not.toBe("2026-11-10");
  await expect(page.getByRole("status")).toBeFocused();
});

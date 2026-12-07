/**
 * The night the clocks go back, a journey reads "02:30 → 02:10, 40 min": the page says why.
 * The test feed has no such night, so the API's answer is given a journey over the change here
 * (the server's side is in tests/clock-change.test.ts).
 */
import { expect, test } from "./fixtures.js";

const SEARCH = "/?from=alpha&to=delta&date=2026-11-10&time=07:58";

test("a journey over the clock change says the clocks go back during it", async ({ page }) => {
  await page.route(/\/api\/plan\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const [first, ...rest] = body.journeys;
    const changed = { ...first, clockChange: { before: "03:00", after: "02:00", minutes: -60 } };
    await route.fulfill({ response, json: { ...body, journeys: [changed, ...rest] } });
  });
  await page.goto(SEARCH);
  const journeys = page.locator("#results li.journey");
  await expect(journeys.first().locator(".clock-note")).toHaveText(
    "The clocks go back from 03:00 to 02:00 during this journey, so it takes an hour longer than its times suggest.",
  );
  await expect(journeys.nth(1).locator(".clock-note")).toHaveCount(0);
});

test("an ordinary journey has no note", async ({ page }) => {
  await page.goto(SEARCH);
  await expect(page.locator("#results li.journey").first()).toBeVisible();
  await expect(page.locator(".clock-note")).toHaveCount(0);
});

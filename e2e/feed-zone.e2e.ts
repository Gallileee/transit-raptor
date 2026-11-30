/**
 * The pages on a device set to another zone (New York) than the feed's (Prague): today and now
 * are Prague's. The test feed has no agency.txt (the server answers with its own zone), so the
 * API's answers are given Prague's zone here, as a server running PID's feed gives them.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";

test.use({ timezoneId: "America/New_York" });

const PRAGUE = "Europe/Prague";

/** Every answer names Prague's zone; `release` holds /api/feed back until the test says so. */
async function inPrague(page: Page, release?: Promise<void>) {
  await page.route("**/api/feed", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await release;
    await route.fulfill({ response, json: { ...body, timeZone: PRAGUE } });
  });
  await page.route(/\/api\/(plan|departures)\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, feed: body.feed && { ...body.feed, timeZone: PRAGUE } } });
  });
}

test("the journey form fills in Prague's date and time, already the next day there", async ({ page }) => {
  // 23:30 UTC: 18:30 on the 10th in New York, 00:30 on the 11th in Prague.
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 10, 23, 30)) });
  await inPrague(page);
  await page.goto("/");
  await expect(page.locator("#date")).toHaveValue("2026-11-11");
  await expect(page.locator("#time")).toHaveValue("00:30");
  await expect(page.locator("#feed")).toHaveText(/^, valid 2 Nov 2026 to 30 Nov 2026 \(loaded /);
});

test("a search in the URL without a date waits for the feed's zone", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 10, 6, 58)) }); // 01:58 in New York
  await inPrague(page);
  const asked = page.waitForRequest(/\/api\/plan\?/);
  await page.goto("/?from=alpha&to=delta");
  const query = new URL((await asked).url()).searchParams;
  expect([query.get("date"), query.get("time")]).toEqual(["2026-11-10", "07:58"]);
  await expect(page.locator("#results li").first()).toBeVisible();
});

test("a date or time changed before the zone arrives is kept", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 10, 23, 30)) });
  let open!: () => void;
  const held = new Promise<void>((resolve) => (open = resolve));
  await inPrague(page, held);
  const feedAnswered = page.waitForResponse("**/api/feed");
  await page.goto("/");
  await expect(page.locator("#date")).toHaveValue("2026-11-10"); // New York's, for now
  await page.locator("#time").fill("09:15");
  open();
  await feedAnswered;
  await expect(page.locator("#date")).toHaveValue("2026-11-11"); // untouched: Prague's
  await expect(page.locator("#time")).toHaveValue("09:15");
});

test("a search made before the zone arrives keeps its date and time", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 10, 23, 30)) });
  let open!: () => void;
  const held = new Promise<void>((resolve) => (open = resolve));
  await inPrague(page, held);
  const feedAnswered = page.waitForResponse("**/api/feed");
  await page.goto("/");
  await page.locator("#from").fill("alpha");
  await page.locator("#to").fill("delta");
  const asked = page.waitForRequest(/\/api\/plan\?/);
  await page.locator("#time").press("Enter");
  expect(new URL((await asked).url()).searchParams.get("date")).toBe("2026-11-10"); // New York's
  open();
  await feedAnswered;
  // The journeys shown are for the 10th: the form goes on saying so.
  await expect(page.locator("#date")).toHaveValue("2026-11-10");
  await expect(page.locator("#time")).toHaveValue("18:30");
});

test("the footer says the timetable has ended once it is the next day in Prague", async ({ page }) => {
  // 23:30 UTC on 30 Nov, the timetable's last day: still the 30th in New York, 1 Dec in Prague.
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 30, 23, 30)) });
  await inPrague(page);
  await page.goto("/");
  await expect(page.locator("#feed")).toContainText("ended on 30 Nov 2026");
  await expect(page.locator("#feed")).toHaveClass(/warn/);
});

test("the departures board asks for now in Prague and counts down from it", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.UTC(2026, 10, 10, 6, 58)) }); // 07:58 in Prague
  await inPrague(page);
  // The server's own zone may not be Prague (CI runs in UTC): give the board Prague's instant.
  await page.route("**/api/departures?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, at: "2026-11-10T06:58:00.000Z", feed: { ...body.feed, timeZone: PRAGUE } } });
  });
  const asked = page.waitForRequest(/\/api\/departures\?/);
  await page.goto("/departures?stop=alpha");
  const query = new URL((await asked).url()).searchParams;
  expect([query.get("date"), query.get("time")]).toEqual(["2026-11-10", "07:58"]);
  const first = page.locator("#departures tbody tr").first();
  await expect(first.locator("td").nth(0)).toHaveText("08:00");
  await expect(first.locator("td").nth(1)).toHaveText("2 min");
  await expect(page.locator("#updated")).toHaveText(/^Updated 07:58:0\d$/); // Prague's clock
});

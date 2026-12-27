/**
 * Delays of the journeys shown while the page stays open. The test server has no Golemio key, so
 * its answers are given the live data one would bring (when to ask: tests/refresh-at.test.ts).
 */
import type { Page } from "@playwright/test";
import { expect, searchUrl, test } from "./fixtures.js";

const search = searchUrl({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", window: "0" });
const options = (page: Page) => page.locator("#results").getByRole("option");
const asOf = (page: Page) => page.locator("#as-of");

/** Answers as if it were 07:58; the nth one (from 0) is changed, and asks to be asked again in 2.5 s until `last`. */
async function live(page: Page, change: (body: any, n: number) => void, last = 1) {
  let asked = 0;
  await page.route("**/api/plan?*", async (route) => {
    const n = asked++;
    const response = await route.fetch();
    const body = await response.json();
    const now = Date.parse("2026-11-10T06:58:20Z") + n * 30_000;
    body.live = "on";
    body.feed.timeZone = "Europe/Prague";
    body.answeredAt = new Date(now).toISOString();
    body.refreshAt = n < last ? new Date(now + 2500).toISOString() : null;
    for (const journey of body.journeys) {
      journey.left = false;
      journey.leftAt = new Date(now + 3_600_000).toISOString();
      for (const leg of journey.legs) if (leg.kind === "ride") leg.delay = 0;
    }
    change(body, n);
    if (body.status) await route.fulfill({ status: body.status, json: {} });
    else await route.fulfill({ response, json: body });
  });
  return () => asked;
}

const bus300 = { mode: "bus", line: "300", headsign: "Delta, Náměstí", from: { name: "Alpha", platform: "", lat: 50, lon: 14 }, departure: "08:05" };
/** Bus 300 is cancelled: the server plans around it. */
function without300(body: any) {
  body.avoided = [bus300];
  body.journeys = body.journeys.filter((j: any) => j.legs[0].line !== "300");
}

test("a delay changes in its place, and what is selected, open and focused stays", async ({ page }) => {
  const asked = await live(page, (body, n) => (body.journeys[0].legs[0].delay = n * 240));
  await page.goto(search);
  const first = options(page).nth(0);
  await first.locator("summary").click();
  await expect(first.locator(".delay")).toHaveText("on time");
  await expect(asOf(page)).toHaveText("Delays as of 07:58:20.");
  await expect(first.locator(".delay")).toHaveText("+4 min");
  await expect(asOf(page)).toHaveText("Delays as of 07:58:50.");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first.locator("details")).toHaveAttribute("open");
  await expect(first.locator("summary")).toBeFocused();
  await page.waitForTimeout(2800);
  expect(asked()).toBe(2); // refreshAt was null
});

test("a popup open on the map stays open", async ({ page }) => {
  await live(page, (body, n) => (body.journeys[0].legs[0].delay = n * 240));
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await page.locator(".leaflet-overlay-pane path[fill='#fff'][stroke='#1c2430']").first().click();
  await expect(page.locator(".leaflet-popup")).toContainText("08:05 Alpha");
  await expect(options(page).nth(0).locator(".delay")).toHaveText("+4 min");
  await page.waitForTimeout(400); // a closed one fades out
  await expect(page.locator(".leaflet-popup")).toHaveCount(1);
  await expect(page.locator(".leaflet-popup")).toContainText("08:05 Alpha");
});

test("a ride cancelled since is marked, and the other journeys are shown when asked for", async ({ page }) => {
  const asked = await live(page, (body, n) => n > 0 && without300(body));
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await expect(page.locator("#cancelled")).toBeHidden();
  await expect(page.locator("#cancelled")).toContainText("Cancelled since you searched: bus 300 at 08:05 from Alpha.");
  await expect(options(page)).toHaveCount(2); // the list stays
  await expect(options(page).nth(0)).toContainText("bus 300 at 08:05 is canceled");
  await expect(options(page).nth(0).locator(".delay")).toHaveCount(0);
  await expect(page.locator(".canceled-leg")).toHaveCount(1);

  await page.getByRole("button", { name: "Show other journeys" }).focus();
  await page.keyboard.press("Enter");
  await expect(options(page)).toHaveCount(1);
  await expect(options(page).nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#cancelled")).toBeHidden();
  await expect(page.locator("#avoided")).toContainText("Planned around a cancelled trip: bus 300 at 08:05 from Alpha.");
  await expect(page.getByRole("status")).toBeFocused();
  expect(asked()).toBe(3);
});

test("a ride that runs after all isn't cancelled any more", async ({ page }) => {
  await live(page, (body, n) => n === 1 && without300(body), 2);
  await page.goto(search);
  await expect(options(page).nth(0)).toContainText("is canceled");
  await expect(options(page).nth(0)).not.toContainText("is canceled");
  await expect(options(page).nth(0).locator(".delay")).toHaveText("on time");
  await expect(page.locator("#cancelled")).toBeHidden();
});

test("a cancelled ride stays cancelled while the source doesn't answer", async ({ page }) => {
  const asked = await live(page, (body, n) => {
    if (n === 1) without300(body);
    if (n === 2) body.live = "error"; // planned on the timetable again: bus 300 is back in the answer
  }, 2);
  await page.goto(search);
  await expect(options(page).nth(0)).toContainText("is canceled");
  await expect(page.getByRole("status")).toContainText("live delays unavailable");
  expect(asked()).toBe(3);
  await expect(options(page).nth(0)).toContainText("bus 300 at 08:05 is canceled");
  await expect(page.locator("#cancelled")).toContainText("bus 300 at 08:05 from Alpha");
});

test("waits longer after each failure in a row", async ({ page }) => {
  await page.clock.install();
  const asked = await live(page, (body, n) => n > 0 && (body.status = 400));
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  for (const [seconds, times] of [[3, 2], [32, 3], [32, 3], [32, 4]] as const) {
    await page.clock.runFor(seconds * 1000);
    await page.waitForTimeout(400); // for the answer, and for a question too many
    expect(asked()).toBe(times);
  }
});

test("the focus stays on its control when a warning appears before it", async ({ page }) => {
  await live(page, (body, n) => n > 0 && without300(body));
  await page.goto(search);
  const first = options(page).nth(0);
  await first.locator("summary").focus();
  await expect(first.getByRole("button", { name: "Show stop on map" })).toBeVisible();
  await expect(first.locator("summary")).toBeFocused();
});

test("says so when the delays can't be refreshed, keeps them, and tries again", async ({ page }) => {
  await page.clock.install();
  const asked = await live(page, (body, n) => {
    if (n === 1) body.status = 400;
    else body.journeys[0].legs[0].delay = n === 0 ? 120 : 300;
  });
  await page.goto(search);
  const delay = options(page).nth(0).locator(".delay");
  await expect(delay).toHaveText("+2 min");
  await page.clock.runFor(3000);
  await expect(asOf(page)).toHaveText("Delays as of 07:58:20. They can't be updated now, trying again.");
  await expect(delay).toHaveText("+2 min");
  await page.clock.runFor(20_000);
  expect(asked()).toBe(2);
  await page.clock.runFor(12_000);
  await expect(delay).toHaveText("+5 min");
  await expect(asOf(page)).toHaveText("Delays as of 07:59:20.");
});

test("says when the source stops answering, and shows no old delays", async ({ page }) => {
  await live(page, (body, n) => {
    if (n === 0) return;
    body.live = "limited";
    for (const journey of body.journeys) for (const leg of journey.legs) if (leg.kind === "ride") leg.delay = null;
  });
  await page.goto(search);
  await expect(page.getByRole("status")).toHaveText(/2 journeys \(\d+ ms\) · live delays from PID$/);
  await expect(page.getByRole("status")).toHaveText(/2 journeys \(\d+ ms\) · live delays paused \(too many requests to PID\)$/);
  await expect(options(page).locator(".delay")).toHaveCount(0);
  await expect(asOf(page)).toBeHidden();
});

test("a page in the background asks once it is looked at", async ({ page }) => {
  const asked = await live(page, (body, n) => (body.journeys[0].legs[0].delay = n * 240));
  const look = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await look(true);
  await page.waitForTimeout(3200);
  expect(asked()).toBe(1);
  await look(false);
  await expect(options(page).nth(0).locator(".delay")).toHaveText("+4 min");
});

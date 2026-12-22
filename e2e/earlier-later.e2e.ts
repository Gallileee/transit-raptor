/** "Earlier" and "Later" under the journeys: the list, the URL, the map and the keyboard. */
import { expect, searchUrl, test } from "./fixtures.js";

type Page = import("@playwright/test").Page;
const headings = (page: Page) => page.locator("#results").getByRole("heading").locator("span:first-child");
const selected = (page: Page) => page.locator('#results [aria-selected="true"] h2 span').first();
const earlier = (page: Page) => page.getByRole("button", { name: "Earlier" });
const later = (page: Page) => page.getByRole("button", { name: "Later" });
const search = { from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", window: "0" };
const steps = (page: Page) => ["earlier", "later"].map((s) => new URL(page.url()).searchParams.get(s));

test("add journeys by keyboard; the selected one, the map and the focus stay, and a reload shows the same", async ({ page }) => {
  await page.goto(searchUrl(search));
  await expect(headings(page)).toHaveText(["08:05 → 08:30", "08:00 → 08:15"]);
  await page.locator("#results li.journey").nth(1).click();
  const map = () => page.locator("#map path.leaflet-interactive").evaluateAll((paths) => paths.map((p) => p.getAttribute("d")));
  await page.waitForTimeout(500); // the map's own zoom
  const drawn = await map();
  await page.locator("#results details").first().evaluate((d: HTMLDetailsElement) => (d.open = true));

  await later(page).focus();
  await page.keyboard.press("Enter");
  await expect(headings(page)).toHaveText(["08:00 → 08:15", "08:05 → 08:30", "08:10 → 08:25", "23:55 → 00:30 (+1)", "08:00 (+1) → 08:15 (+1)"]);
  await expect(page.getByRole("status")).toContainText("2026-11-10: 5 journeys, 3 later added");
  await expect(selected(page)).toHaveText("08:00 → 08:15");
  await expect(page.locator("#results details[open]")).toHaveCount(1);
  expect(await map()).toEqual(drawn);
  await expect(later(page)).toBeFocused();
  expect(steps(page)).toEqual([null, "1"]);

  await page.keyboard.press("Shift+Tab");
  await expect(earlier(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(headings(page)).toHaveCount(8);
  await expect(headings(page).first()).toHaveText("08:05 (-1) → 08:30 (-1)");
  await expect(selected(page)).toHaveText("08:00 → 08:15");
  await expect(page.locator("#results li.journey").first()).toBeInViewport();
  expect(steps(page)).toEqual(["1", "1"]);

  const all = await headings(page).allTextContents();
  await page.reload();
  await expect(headings(page)).toHaveText(all);
  await expect(selected(page)).toHaveText("08:00 → 08:15"); // the search's own, not the first added
  // A stop of the evening before links to that evening's board.
  await expect(page.locator("#results li.journey").first().locator(".stop-link").first()).toHaveAttribute("href", /date=2026-11-09&time=08%3A05/);
});

test("the selected journey is in the URL, unless it is the one suggested", async ({ page }) => {
  await page.goto(searchUrl(search));
  await expect(selected(page)).toHaveText("08:05 → 08:30"); // first of the short answer, which goes by changes
  const chosen = () => new URL(page.url()).searchParams.get("journey");
  expect(chosen()).toBeNull();
  await later(page).click();
  await expect(headings(page)).toHaveCount(5);
  await expect(selected(page)).toHaveText("08:05 → 08:30");
  expect(chosen()).toBe("08:05-08:30-300");
  await page.reload();
  await expect(headings(page)).toHaveCount(5);
  await expect(selected(page)).toHaveText("08:05 → 08:30");
  await page.locator("#results li.journey").nth(4).click();
  await page.reload();
  await expect(selected(page)).toHaveText("08:00 (+1) → 08:15 (+1)");
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect(headings(page)).toHaveCount(2);
  expect(chosen()).toBeNull();
});

test("a place within walking distance: says how long the walk is, and that it is faster", async ({ page }) => {
  await page.goto(searchUrl({ from: "bravo", to: "bravo gate", date: "2026-11-10", time: "08:00" }));
  await expect(page.getByRole("status")).toHaveText("No journey from Bravo to Bravo Gate is faster than walking, about 1 min.");
  await later(page).click();
  await expect(page.getByText("No later journeys faster than walking up to the end of 11 Nov 2026.")).toBeVisible();

  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    const body = { ...(await response.json()), walk: { minutes: 7 }, ends: { earlier: { reason: "time", date: "2026-11-10" }, later: null } };
    await route.fulfill({ response, json: body });
  });
  await page.goto(searchUrl(search));
  await expect(page.getByText("On foot it is about 7 min. Only journeys faster than that are listed.")).toBeVisible();
  await expect(page.getByText("Stopped here, as looking further took too long: search from an earlier time to go on.")).toBeVisible();
});

test("say why they end, and stay for the focus", async ({ page }) => {
  await page.goto(searchUrl({ ...search, date: "2026-11-30" }));
  await later(page).press("Enter");
  await expect(headings(page)).toHaveCount(4);
  await expect(page.getByText("No later journeys: the timetable ends on 30 Nov 2026.")).toBeVisible();
  await expect(later(page)).toHaveAttribute("aria-disabled", "true");
  await expect(later(page)).toBeFocused();
  await later(page).press("Enter");
  expect(steps(page)).toEqual([null, "1"]);
  await expect(earlier(page)).not.toHaveAttribute("aria-disabled");
});

test("continue the search shown, not what the form says since; a new search starts over", async ({ page }) => {
  await page.goto(searchUrl({ ...search, later: "1" }));
  await expect(headings(page)).toHaveCount(5);
  await page.getByLabel("From", { exact: true }).fill("Charlie");
  await earlier(page).click();
  await expect(headings(page)).toHaveCount(8);
  expect(new URL(page.url()).searchParams.get("from")).toBe("alpha");
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect(page.getByRole("status")).toContainText("Charlie → Delta");
  expect(steps(page)).toEqual([null, null]);
});

test("find journeys around an empty answer", async ({ page }) => {
  await page.goto(searchUrl({ from: "charlie", to: "echo", date: "2026-11-10", time: "10:00" }));
  await expect(page.getByRole("status")).toHaveText("No journey from Charlie to Echo.");
  await earlier(page).click();
  await expect(headings(page)).toHaveText(["08:23 (-1) → 08:40 (-1)", "08:23 → 08:40"]);
  await expect(page.getByText("No earlier journeys from the start of 9 Nov 2026.")).toBeVisible();
  await expect(page.locator('#results [aria-selected="true"]')).toHaveCount(1);
  await expect(page.locator("#map path.leaflet-interactive").first()).toBeAttached();
});

test("arriving by a time: later ones say they are too late for it", async ({ page }) => {
  await page.goto(searchUrl({ ...search, time: "08:24", arriveBy: "1" }));
  await later(page).click();
  await expect(page.getByRole("status")).toContainText("arriving by 08:24: 4 journeys, 3 of them later than that, 3 later added");
  await expect(page.locator("#results").getByText("Arrives after 08:24")).toHaveCount(3);
});

test("keep the list when the server doesn't answer, and work on the next press", async ({ page }) => {
  await page.goto(searchUrl(search));
  await expect(headings(page)).toHaveCount(2);
  const answer = (body: string) => page.route("**/api/plan?*", (route) => route.fulfill({ status: 200, body }), { times: 1 });
  await answer("not JSON");
  await later(page).click();
  await expect(page.getByRole("status")).toHaveText("The server can't be reached.");
  await expect(headings(page)).toHaveCount(2);
  expect(steps(page)).toEqual([null, null]);
  await later(page).click();
  await expect(headings(page)).toHaveCount(5);
});

test("a slow answer doesn't come back over a newer search, and a double click is one step", async ({ page }) => {
  await page.goto(searchUrl(search));
  await expect(headings(page)).toHaveCount(2);
  await later(page).dblclick();
  await expect(headings(page)).toHaveCount(5);
  expect(steps(page)).toEqual([null, "1"]);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/plan?*earlier=1*", async (route) => {
    await held;
    await route.continue();
  });
  await earlier(page).click();
  await page.getByLabel("Time").fill("08:06");
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect(headings(page)).toHaveText(["08:10 → 08:25"]);
  const answered = page.waitForResponse(/earlier=1/);
  release();
  await answered;
  await page.waitForTimeout(100);
  await expect(headings(page)).toHaveText(["08:10 → 08:25"]);
  expect(steps(page)).toEqual([null, null]);
});

test("fit a phone, in reach of a thumb", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(searchUrl({ ...search, earlier: "2", later: "2" }));
  await expect(headings(page)).toHaveCount(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect((await later(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

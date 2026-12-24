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
    body.journeys[1].leftAt = new Date(Date.now() + 3_600_000).toISOString();
    body.answeredAt = new Date().toISOString();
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

/** Answers as if it were now: the first journey leaves `soon` ms from now, the second in an hour. */
async function leavingSoon(page: import("@playwright/test").Page, soon: number, again: (journeys: { left: boolean; leftAt: string; legs: { delay?: number }[] }[]) => void) {
  let asked = 0;
  await page.route("**/api/plan?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    // The server's clock is an hour behind this one: only its own counts.
    const now = Date.now() - 3_600_000;
    body.answeredAt = new Date(now).toISOString();
    body.journeys.forEach((j: { left: boolean; leftAt: string }, i: number) => {
      j.left = false;
      j.leftAt = new Date(now + (i === 0 ? soon : 3_600_000)).toISOString();
    });
    if (asked++ > 0) again(body.journeys);
    await route.fulfill({ response, json: body });
  });
  return () => asked;
}

test("marks a journey that leaves while the page is open, and keeps the place", async ({ page }) => {
  const asked = await leavingSoon(page, 2500, (journeys) => (journeys[0]!.left = true));
  await page.goto(search);
  const first = options(page).nth(0);
  await expect(first).toHaveAttribute("aria-selected", "true");
  await first.locator("summary").click();
  await expect(options(page).getByText("Already left")).toHaveCount(0);
  await expect(first.getByText("Already left")).toBeVisible();
  expect(asked()).toBe(2);
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first.locator("details")).toHaveAttribute("open");
  await expect(first.locator("summary")).toBeFocused();
  // A reload would suggest the other one now: the address says which is selected.
  expect(new URL(page.url()).searchParams.get("journey")).toMatch(/^08:05-/);
});

test("doesn't mark one whose vehicle turns out to be late, and shows the delay", async ({ page }) => {
  await leavingSoon(page, 1500, (journeys) => {
    journeys[0]!.leftAt = new Date(Date.now()).toISOString(); // an hour from now, by that clock
    journeys[0]!.legs[0]!.delay = 300;
  });
  await page.goto(search);
  await expect(options(page).nth(0).getByText("+5 min")).toBeVisible();
  await expect(options(page).getByText("Already left")).toHaveCount(0);
});

test("goes by what it knew when the server can't be reached, and offers to leave now after the last", async ({ page }) => {
  let down = false;
  await page.route("**/api/plan?*", async (route) => {
    if (down) return route.fulfill({ status: 400, json: {} });
    down = true;
    const response = await route.fetch();
    const body = await response.json();
    const now = Date.now() - 3_600_000; // as above
    body.answeredAt = new Date(now).toISOString();
    body.journeys.forEach((j: { left: boolean; leftAt: string }, i: number) => {
      j.left = false;
      j.leftAt = new Date(now + 1500 + i * 2000).toISOString();
    });
    await route.fulfill({ response, json: body });
  });
  await page.goto(search);
  await expect(options(page).nth(0).getByText("Already left")).toBeVisible();
  await expect(page.getByText("All of these have already left.")).toBeVisible();
  await expect(options(page).getByText("Already left")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Leave now instead" })).toBeVisible();
});

test("asks once, not over and over, after the device's clock is put forward", async ({ page }) => {
  const asked = await leavingSoon(page, 1500, (journeys) => (journeys[0]!.left = true));
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 7_200_000;
  });
  await expect.poll(asked).toBe(2);
  await page.waitForTimeout(1300);
  expect(asked()).toBe(2);
});

test("marks them though the device's clock is put back", async ({ page }) => {
  await leavingSoon(page, 2000, (journeys) => (journeys[0]!.left = true));
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() - 7_200_000;
  });
  await expect(options(page).nth(0).getByText("Already left")).toBeVisible();
});

/** The first search leaves soon; its refresh and every later question wait to be let go. */
async function held(page: import("@playwright/test").Page) {
  const release: (() => void)[] = [];
  await page.route("**/api/plan?*", async (route) => {
    const n = release.length;
    if (n > 0) await new Promise<void>((resolve) => release.push(resolve));
    else release.push(() => {});
    const response = await route.fetch();
    const body = await response.json();
    const now = Date.now();
    body.answeredAt = new Date(now).toISOString();
    body.journeys.forEach((j: { left: boolean; leftAt: string }) => {
      j.left = n === 1; // the refresh says they have
      j.leftAt = new Date(now + (n === 1 ? 0 : 1500)).toISOString();
    });
    await route.fulfill({ response, json: body }).catch(() => {}); // the page may have given up on it
  });
  return release;
}

test("drops a refresh overtaken by a new search, and watches the new one's journeys", async ({ page }) => {
  const asked = await held(page);
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await expect.poll(() => asked.length).toBe(2); // the refresh
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect.poll(() => asked.length).toBe(3);
  asked[1]!();
  await page.waitForTimeout(400);
  await expect(page.getByRole("status")).toHaveText("Searching…");
  await expect(page.getByText("already left")).toBeHidden();
  asked[2]!();
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).getByText("Already left")).toHaveCount(0);
  await expect.poll(() => asked.length).toBe(4); // the new journeys' own refresh
});

test("isn't kept from watching a new search by a refresh that never answers", async ({ page }) => {
  const asked = await held(page);
  await page.goto(search);
  await expect.poll(() => asked.length).toBe(2);
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect.poll(() => asked.length).toBe(3);
  asked[2]!();
  await expect.poll(() => asked.length).toBe(4);
});

test("doesn't wait for ever for a refresh", async ({ page }) => {
  await page.clock.install();
  const asked = await held(page);
  await page.goto(search);
  await expect(options(page)).toHaveCount(2);
  await page.clock.runFor(3000);
  await expect.poll(() => asked.length).toBe(2);
  await page.clock.runFor(16_000);
  await expect(page.getByText("All of these have already left.")).toBeVisible(); // by what was known
});

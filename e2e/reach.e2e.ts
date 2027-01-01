/** Reach (/reach): the coloured areas, the slider, a press on the map, two people, one stop, the URL. */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.js";

const AT = { date: "2026-11-10", time: "08:00", window: "0" };
const open = (page: Page, params: Record<string, string>) => page.goto(`/reach?${new URLSearchParams({ ...AT, ...params })}`);
const status = (page: Page) => page.locator("#status");
const popup = (page: Page) => page.locator(".leaflet-popup-content");

/** How many pixels of the map are coloured. */
const coloured = (page: Page) =>
  page.locator(".field canvas").evaluateAll((all) =>
    (all as HTMLCanvasElement[]).reduce((sum, c) => {
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
      return sum + n;
    }, 0),
  );

async function slideTo(page: Page, value: number) {
  await page.locator("#within").evaluate((input, v) => {
    (input as HTMLInputElement).value = String(v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test("shows what is within the time, and the slider changes it without asking the server", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/reach") && asked.push(r.url()));
  await open(page, { from: "alpha", within: "20" });
  await expect(status(page)).toHaveText("From Alpha, setting off at 08:00: 6 stops within 20 min.");
  await expect(page.locator("#from")).toHaveValue("Alpha");
  await expect.poll(() => coloured(page)).toBeGreaterThan(100);
  const near = await coloured(page);

  await slideTo(page, 60);
  await expect(status(page)).toContainText("within 60 min.");
  await expect.poll(() => coloured(page)).toBeGreaterThan(near);
  await expect(page).toHaveURL(/within=60/);
  await expect(page.locator("#within-text")).toHaveText("60 min");
  await slideTo(page, 0);
  await expect(status(page)).toContainText("within 5 min.");
  await expect.poll(() => coloured(page)).toBeLessThan(near);
  expect(asked).toHaveLength(1);
});

test("the slider works by keyboard, and says minutes", async ({ page }) => {
  await open(page, { from: "Alpha", within: "30" });
  await expect(status(page)).toContainText("within 30 min.");
  const slider = page.getByRole("slider", { name: "Within" });
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "35 minutes");
  await expect(status(page)).toContainText("within 35 min.");
});

test("a press on the map says how long it takes there, and links to the journeys", async ({ page }) => {
  await open(page, { from: "Alpha", within: "15" });
  await expect(status(page)).toContainText("within 15 min.");
  const box = (await page.locator("#map").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(popup(page)).toContainText(/About \d+ min/);
  await popup(page).getByRole("link", { name: "Journeys" }).click();
  await expect(page).toHaveURL(/\/\?from=Alpha&to=.+&date=2026-11-10&time=08%3A00&window=0$/);
  await expect(page.locator(".journey").first()).toBeVisible();
});

test("two people: where both can be, the best places to meet, and each one's way", async ({ page }) => {
  await open(page, { from: "alpha", with: "charlie", within: "60" });
  await expect(status(page)).toHaveText(/^Alpha and Charlie, setting off at 08:00: both reach \d+ stops within 60 min\.$/);
  await expect(page.locator("#with")).toHaveValue("Charlie");
  const first = page.locator("#places button").first();
  await expect(first).toHaveText(/^Charlie10 min and 0 min$/);
  await first.click();
  await expect(popup(page)).toContainText("Both there in about 10 min");
  await expect(popup(page)).toContainText("From Alpha: 10 min to Charlie.");
});

test("how long to one stop: by name, unknown or not reached", async ({ page }) => {
  await open(page, { from: "Alpha" });
  await expect(status(page)).toContainText("within 30 min.");
  const ask = async (name: string) => {
    await page.locator("#to").fill(name);
    await page.locator("#to").press("Enter");
  };
  const told = page.locator("#told");
  await ask("charlie");
  await expect(told).toContainText("From Alpha to Charlie: 10 min.");
  await expect(told.getByRole("link", { name: "Journeys" })).toHaveAttribute("href", /to=Charlie/);
  await ask("foxtrot");
  await expect(told).toHaveText("Which one? Foxtrot North, Foxtrot South.");
  await ask("nowhere");
  await expect(told).toContainText('No stop is called "nowhere"');
  await ask("kilo street");
  await expect(told).toContainText("From Alpha to Kilo Street: more than 90 min.");
});

test("an unknown or ambiguous stop says which of the two fields it is", async ({ page }) => {
  await open(page, { from: "Alpha", with: "foxtrot" });
  await expect(status(page)).toHaveText('meeting someone from: "foxtrot" matches several stops');
  await page.getByRole("button", { name: "Foxtrot South" }).click();
  await expect(page.locator("#with")).toHaveValue("Foxtrot South");
  await expect(status(page)).toContainText("Alpha and Foxtrot South");
  await expect(page.locator("#suggestions")).toBeHidden();
});

test("a date the timetable doesn't cover is said, and an old answer never replaces a newer one", async ({ page }) => {
  await open(page, { from: "Alpha", date: "2030-01-01" });
  await expect(page.locator("#notice")).toContainText("The timetable covers");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/api\/reach\?from=Charlie/, async (route) => {
    await held;
    await route.continue().catch(() => {}); // given up by then
  });
  await page.locator("#date").fill("2026-11-10");
  await page.locator("#from").fill("Charlie");
  await page.getByRole("button", { name: "Show on map" }).click();
  await page.locator("#from").fill("Alpha");
  await page.getByRole("button", { name: "Show on map" }).click();
  await expect(status(page)).toContainText("From Alpha");
  release();
  await page.waitForTimeout(200);
  await expect(status(page)).toContainText("From Alpha");
  await expect(page.locator("#notice")).toBeHidden();
});

test("the server can't be reached: it says so, and works again after", async ({ page }) => {
  await page.goto("/reach");
  await page.route(/api\/reach/, (route) => route.fulfill({ status: 200, body: "not json" }));
  await page.locator("#from").fill("Alpha");
  await page.locator("#date").fill("2026-11-10");
  await page.locator("#time").fill("08:00");
  await page.getByRole("button", { name: "Show on map" }).click();
  await expect(status(page)).toHaveText("The server can't be reached. Try again.");
  await page.unroute(/api\/reach/);
  await page.getByRole("button", { name: "Show on map" }).click();
  await expect(status(page)).toHaveText(/^From Alpha, setting off in the hour after 08:00: \d+ stops? usually within 30 min\.$/);
});

test("fits a phone, with the slider and the map in view together", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, { from: "Alpha", with: "Charlie" });
  await expect(page.locator("#places button").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.locator("#within").scrollIntoViewIfNeeded();
  await page.locator("#places button").first().click();
  await expect(popup(page)).toBeInViewport();
});

test("step-free is asked for and kept in the link", async ({ page }) => {
  await open(page, { from: "Alpha", stepFree: "1", within: "30" });
  await expect(status(page)).toHaveText(/ step-free within 30 min\.$/);
  await expect(page.locator("#stepFree")).toBeChecked();
  await page.locator("#to").fill("Delta");
  await page.locator("#to").press("Enter");
  await expect(page.locator("#told").getByRole("link")).toHaveAttribute("href", /stepFree=1/);
});

test("a newer question about a stop isn't answered by an older one", async ({ page }) => {
  await open(page, { from: "Alpha" });
  await expect(status(page)).toContainText("within 30 min.");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/api\/stops\?q=Echo/, async (route) => {
    await held;
    await route.continue();
  });
  const to = page.locator("#to");
  await to.fill("Echo");
  await to.press("Enter");
  await to.fill("Charlie");
  await to.press("Enter");
  await expect(page.locator("#told")).toContainText("to Charlie");
  const answered = page.waitForResponse(/api\/stops\?q=Echo/);
  release();
  await answered;
  await page.waitForTimeout(200);
  await expect(page.locator("#told")).toContainText("to Charlie");
  await expect(to).toHaveValue("Charlie");
});

test("a link with a date, time or slider that is none searches from now", async ({ page }) => {
  await page.goto("/reach?from=Alpha&date=garbage&time=zz&within=abc");
  await expect(status(page)).toHaveText(/setting off in the hour after \d\d:\d\d: \d+ stops? usually within 30 min\.$/);
  await expect(page.locator("#date")).toHaveValue(/^\d{4}-\d\d-\d\d$/);
  await expect(page).toHaveURL(/date=\d{4}-\d\d-\d\d&time=\d\d%3A\d\d/);
});

test("the search of the link doesn't come after one made meanwhile", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/api\/feed/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/reach?from=Alpha");
  await page.locator("#from").fill("Charlie");
  await page.getByRole("button", { name: "Show on map" }).click();
  await expect(status(page)).toContainText("From Charlie");
  await page.locator("#from").fill("fox");
  const answered = page.waitForResponse(/api\/feed/);
  release();
  await answered;
  await page.waitForTimeout(200);
  await expect(status(page)).toContainText("From Charlie");
});

test("a place to meet chosen by keyboard: on to its details, and back when they close", async ({ page }) => {
  await open(page, { from: "Alpha", with: "Charlie" });
  const first = page.locator("#places button").first();
  await first.press("Enter");
  await expect(page.locator(".point-popup")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup(page)).toHaveCount(0);
  await expect(first).toBeFocused();
});

// Being there by a time: `to` instead of `from`, everything the other way round.

test("arrive by: the form says it, the server is asked with `to`, and so is the link", async ({ page }) => {
  await open(page, { from: "Alpha" });
  await expect(status(page)).toContainText("From Alpha");
  const asked = page.waitForRequest(/api\/reach/);
  await page.getByRole("radio", { name: "Arrive by" }).check({ force: true });
  await expect(page.locator("#from-label")).toHaveText("To");
  await expect(page.locator("#with-label")).toHaveText("And someone else to (optional)");
  await expect(page.locator("#window option")).toHaveText(["some time in the hour before", "by just that time"]);
  // Until it is searched for, what is shown is still the answer before.
  await expect(page.locator("#how-long")).toHaveText("How long to…");
  await page.locator("#from").fill("delta");
  await page.locator("#time").fill("08:15");
  await page.getByRole("button", { name: "Show on map" }).click();
  const url = new URL((await asked).url());
  expect([url.searchParams.get("to"), url.searchParams.has("from")]).toEqual(["delta", false]);
  await expect(status(page)).toHaveText(/^To Delta, Náměstí, there by 08:15: \d+ stops? within 30 min\.$/);
  await expect(page.locator("#how-long")).toHaveText("How long from…");
  await expect(page).toHaveURL(/\?to=Delta%2C\+N.*window=0/);
  expect(new URL(page.url()).searchParams.has("from")).toBe(false);
  await page.reload();
  await expect(status(page)).toContainText("To Delta, Náměstí, there by 08:15");
  await expect(page.getByRole("radio", { name: "Arrive by" })).toBeChecked();
});

test("arrive by: how long from a stop, and the journeys from it", async ({ page }) => {
  await open(page, { from: "", to: "Delta", time: "08:15" });
  await expect(status(page)).toContainText("To Delta");
  await page.locator("#to").fill("alpha");
  await page.locator("#to").press("Enter");
  await expect(page.locator("#told")).toContainText("From Alpha to Delta, Náměstí: 15 min, leave by 08:00.");
  await page.locator("#told").getByRole("link", { name: "Journeys" }).click();
  await expect(page).toHaveURL(/\/\?from=Alpha&to=Delta.*&time=08%3A15&window=0&arriveBy=1/);
  await expect(page.getByRole("radio", { name: "Arrive by" })).toBeChecked();
  await expect(page.locator(".journey").first()).toContainText("08:00");
});

test("arrive by: a press on the map tells the way in the order one goes it", async ({ page }) => {
  await open(page, { from: "", to: "Delta", time: "08:15", within: "15" });
  await expect(status(page)).toContainText("within 15 min.");
  await page.locator("#to").fill("alpha");
  await page.locator("#to").press("Enter");
  const box = (await page.locator("#map").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(popup(page)).toContainText(/About \d+ min/);
  await expect(popup(page)).toContainText(/on foot to |\d+ min from /);
  await expect(popup(page)).not.toContainText("then 0 min");
});

test("arrive by, two places: where one could live with both in reach", async ({ page }) => {
  await open(page, { from: "", to: "delta", with: "charlie", time: "08:30", within: "60" });
  await expect(status(page)).toHaveText(/^Delta, Náměstí and Charlie, there by 08:30: \d+ stops? within 60 min of both\.$/);
  await expect(page.locator("#meeting h2")).toHaveText("Best places for both");
  await page.locator("#places button").first().click();
  await expect(popup(page)).toContainText(/Both within about \d+ min/);
  await expect(popup(page)).toContainText("To Charlie: ");
});

test("arrive by: an unknown stop says which field it is", async ({ page }) => {
  await open(page, { from: "", to: "Delta", with: "foxtrot", time: "08:30" });
  await expect(status(page)).toHaveText('and someone else to: "foxtrot" matches several stops');
  await page.getByRole("button", { name: "Foxtrot South" }).click();
  await expect(page.locator("#with")).toHaveValue("Foxtrot South");
});

test("arrive by, shortly after midnight: the notice is about the evening's timetable, which is searched", async ({ page }) => {
  const { firstDate, lastDate } = await (await page.request.get("/api/feed")).json();
  const dayAfter = new Date(Date.parse(lastDate) + 86_400_000).toISOString().slice(0, 10);
  await open(page, { from: "", to: "Delta", time: "00:20", date: firstDate });
  await expect(page.locator("#notice")).toContainText("The timetable covers");
  await open(page, { from: "", to: "Delta", time: "00:20", date: dayAfter });
  await expect(status(page)).toContainText("To Delta");
  await expect(page.locator("#notice")).toBeHidden();
});

// When to leave: the answer says which instant the deadline is, as the test feed's zone is the server's.

/** The answers are about a deadline at this instant, in Prague (on a day without service, those of an ordinary one). */
async function deadlineAt(page: Page, at: string) {
  await page.route(/\/api\/reach\?/, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(/date=[\d-]+/, `date=${AT.date}`) });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, at, feed: { ...body.feed, timeZone: "Europe/Prague" } } });
  });
}
const pressAlpha = async (page: Page) => {
  await page.locator("#to").fill("alpha");
  await page.locator("#to").press("Enter");
};

test.describe("on a device in New York", () => {
  test.use({ timezoneId: "America/New_York" });

  test("arrive by: says when to leave, for a stop and in the popup", async ({ page }) => {
    await deadlineAt(page, "2026-11-10T07:15:00Z");
    await open(page, { from: "", to: "Delta", time: "08:15" });
    await expect(status(page)).toContainText("To Delta");
    await pressAlpha(page);
    await expect(page.locator("#told")).toContainText("From Alpha to Delta, Náměstí: 15 min, leave by 08:00.");
    const box = (await page.locator("#map").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const text = await popup(page).textContent();
    const [, minutes, time] = /About (\d+) min, leave by (\d\d:\d\d)/.exec(text!)!;
    expect(time).toBe(new Date(Date.UTC(2026, 10, 10, 8, 15 - Number(minutes))).toISOString().slice(11, 16));
  });

  test("arrive by, the night the clocks go back: which 02:45 it is", async ({ page }) => {
    await deadlineAt(page, "2026-10-25T02:00:00Z"); // 03:00 in winter time
    await open(page, { from: "", to: "Delta", time: "08:15", date: "2026-10-25" });
    await expect(status(page)).toContainText("To Delta");
    await pressAlpha(page);
    await expect(page.locator("#told")).toContainText("15 min, leave by 02:45, after the clocks go back.");
  });
});

test("arrive by, two places: when to leave for each", async ({ page }) => {
  await deadlineAt(page, "2026-11-10T07:30:00Z");
  await open(page, { from: "", to: "delta", with: "charlie", time: "08:30", within: "60" });
  await page.locator("#places button").first().click();
  await expect(popup(page)).toContainText(/To Delta, Náměstí: leave by \d\d:\d\d\./);
  await expect(popup(page)).toContainText(/To Charlie: leave by \d\d:\d\d\./);
});

test("no time to leave by for a whole hour of deadlines, nor when setting off at a time", async ({ page }) => {
  for (const params of [{ from: "", to: "Delta", time: "08:30", window: "60" }, { from: "Delta", time: "08:00" }]) {
    await open(page, params);
    await expect(status(page)).toContainText("Delta");
    await page.locator("#to").fill("charlie");
    await page.locator("#to").press("Enter");
    await expect(page.locator("#told")).toContainText("min");
    await expect(page.locator("#told")).not.toContainText("leave by");
  }
});

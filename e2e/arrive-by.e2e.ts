/** Searching by arrival time on the page: the choice, the URL, the answer and links from it. */
import { expect, searchUrl, test } from "./fixtures.js";

const headings = (page: import("@playwright/test").Page) => page.locator("#results").getByRole("heading");

test("arrive by: chosen in the form, kept in the URL and over a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("radio", { name: "Leave at" })).toBeChecked();
  await page.getByLabel("From", { exact: true }).fill("Alpha");
  await page.getByLabel("To", { exact: true }).fill("Delta");
  await page.getByLabel("Date").fill("2026-11-10");
  await page.getByLabel("Time").fill("08:30");
  await page.getByRole("radio", { name: "Arrive by" }).check();
  await expect(page.getByLabel("Arriving within")).toHaveValue("60");
  await expect(page.locator("#window option").first()).toHaveText("as late as possible");
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect(page.getByRole("status")).toContainText("Alpha → Delta, Náměstí, 2026-11-10, arriving by 08:30: 2 journeys");
  await expect(headings(page)).toHaveText(["08:05 → 08:3025 min · direct", "08:10 → 08:2515 min · 1 change"]);

  expect(new URL(page.url()).searchParams.get("arriveBy")).toBe("1");
  await page.reload();
  await expect(headings(page)).toHaveCount(2);
  await expect(page.getByRole("radio", { name: "Arrive by" })).toBeChecked();
  await expect(page.getByLabel("Arriving within")).toBeVisible();
});

test("arrive by: back to leaving with the keyboard, and the search follows", async ({ page }) => {
  await page.goto(searchUrl({ from: "charlie", to: "echo", date: "2026-11-10", time: "08:39", window: "0", arriveBy: "1" }));
  await expect(page.getByRole("status")).toHaveText("No journey from Charlie to Echo arriving by 08:39.");
  await page.getByRole("radio", { name: "Arrive by" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Leave at" })).toBeChecked();
  await expect(page.getByLabel("Leaving within")).toBeVisible();
  await page.getByLabel("Time").fill("08:15");
  await page.getByRole("button", { name: "Find journeys" }).click();
  await expect(headings(page).first()).toContainText("08:20 → 08:40");
  expect(new URL(page.url()).searchParams.has("arriveBy")).toBe(false);
});

test("arrive by: fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(searchUrl({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:30", arriveBy: "1" }));
  await expect(headings(page)).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

/** "Your trips": the ones searched for, kept in the browser, one press from leaving now. */
import { expect, searchUrl, test } from "./fixtures.js";

const url = (more = {}) => searchUrl({ from: "alpha", to: "delta", date: "2026-11-10", time: "08:00", ...more });
const trips = (page: import("@playwright/test").Page) => page.locator("#trips").getByRole("listitem");
const status = (page: import("@playwright/test").Page) => page.getByRole("status");

test("remembers a trip by its stops' names, and leaves now with a press", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Your trips")).toBeHidden();
  await page.goto(url({ arriveBy: "1" }));
  await expect(status(page)).toContainText("Alpha → Delta, Náměstí");
  await expect(page.getByText("Your trips")).toBeVisible();
  await expect(trips(page)).toBeHidden(); // folded under the answer

  await page.goto("/");
  await expect(trips(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Alpha → Delta, Náměstí", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("No journeys on"); // the test feed is past
  await expect(status(page)).toBeFocused();
  const query = new URL(page.url()).searchParams;
  expect([query.get("from"), query.get("to"), query.has("arriveBy")]).toEqual(["Alpha", "Delta, Náměstí", false]);
  expect(query.get("date")).not.toBe("2026-11-10");
});

test("pins and removes, and keeps the focus in the list", async ({ page }) => {
  for (const to of ["delta", "charlie", "bravo"]) {
    await page.goto(url({ to }));
    await expect(status(page)).toContainText(/ms\)/);
  }
  await page.goto("/");
  await expect(trips(page)).toHaveText(["Alpha → Bravo", "Alpha → Charlie", "Alpha → Delta, Náměstí"]);
  const pin = page.getByRole("button", { name: "Pin Alpha → Delta, Náměstí" });
  await pin.press("Enter");
  await expect(trips(page)).toHaveText(["Alpha → Delta, Náměstí", "Alpha → Bravo", "Alpha → Charlie"]);
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect(pin).toBeFocused();
  await page.reload();
  await expect(trips(page).first()).toHaveText("Alpha → Delta, Náměstí");
  await page.getByRole("button", { name: "Remove Alpha → Bravo" }).press("Enter");
  await expect(page.getByRole("button", { name: "Remove Alpha → Charlie" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your trips")).toBeHidden();
  await expect(page.getByLabel("From", { exact: true })).toBeFocused();
});

test("searches a step-free trip step-free again, and never turns that off", async ({ page }) => {
  await page.goto(url({ to: "charlie", stepFree: "1" }));
  await expect(status(page)).toContainText(/ms\)/);
  await page.goto(url({ to: "charlie" }));
  await expect(status(page)).toContainText(/ms\)/);
  await page.goto("/");
  await expect(trips(page)).toHaveText(["Alpha → Charlie", "Alpha → Charlie step-free"]);
  await page.getByRole("button", { name: "Alpha → Charlie step-free", exact: true }).click();
  await expect(page).toHaveURL(/stepFree=1/);
  await page.getByText("Your trips").click();
  await page.getByRole("button", { name: "Alpha → Charlie", exact: true }).click();
  await expect(page).toHaveURL(/stepFree=1/);
});

test("doesn't remember what no stop is called, and shows a stored name as text", async ({ page }) => {
  await page.goto(url({ to: "nowhere at all" }));
  await expect(status(page)).toContainText("no stop called");
  await expect(page.getByText("Your trips")).toBeHidden();
  await page.evaluate(() => localStorage.setItem("trips", JSON.stringify([{ from: "<img src=x onerror=alert(1)>", to: "B" }, "junk"])));
  await page.goto("/");
  await expect(trips(page)).toHaveText(["<img src=x onerror=alert(1)> → B"]);
  await expect(page.locator("#trips img")).toHaveCount(0);
});

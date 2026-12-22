/** The page can be installed as an app, by the browser's own check (Android's Chrome has the same). */
import { expect, test } from "./fixtures.js";

for (const path of ["/", "/departures"]) {
  test(`${path} can be installed`, async ({ page }) => {
    await page.goto(path);
    const browser = await page.context().newCDPSession(page);
    const { errors, data } = await browser.send("Page.getAppManifest");
    expect(errors).toEqual([]);
    expect(JSON.parse(data!).icons).toHaveLength(4);
    const { installabilityErrors } = await browser.send("Page.getInstallabilityErrors");
    // Playwright's pages are incognito, where nothing can be installed; that is the only objection.
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual([]);
  });
}

test("the maskable icon keeps its drawing inside the circle every launcher shows", async ({ page }) => {
  await page.goto("/");
  const seen = await page.evaluate(async () => {
    const image = new Image();
    image.src = "/icon-maskable-512.png";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, 512, 512);
    const corner = data.slice(0, 4).join();
    let farthest = 0;
    let transparent = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) transparent++;
      // The white line and stops, with their soft edge: more red than the blue behind them.
      if (data[i]! > 60) farthest = Math.max(farthest, Math.hypot(((i / 4) % 512) - 255.5, Math.floor(i / 2048) - 255.5));
    }
    return { corner, farthest, transparent };
  });
  expect(seen).toMatchObject({ corner: "11,92,173,255", transparent: 0 }); // #0b5cad, to the very edge
  expect(seen.farthest).toBeGreaterThan(150);
  expect(seen.farthest).toBeLessThanOrEqual(0.4 * 512);
});

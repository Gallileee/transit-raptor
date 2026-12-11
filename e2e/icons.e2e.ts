/**
 * The icon and the web app manifest, as the browser finds them from both pages. The browser asks
 * for the linked icon by itself (for /favicon.ico when a page links none); the fixture fails a
 * test on any console error, and these load the icon and the manifest under the page's policy.
 */
import { expect, test } from "./fixtures.js";

for (const path of ["/", "/departures"]) {
  test(`${path} links an icon and a manifest that load, with no console errors`, async ({ page }) => {
    const ownRequest = page.waitForResponse((response) => new URL(response.url()).pathname === "/favicon.svg");
    await page.goto(path);
    expect((await ownRequest).status()).toBe(200);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("type", "image/svg+xml");

    // Fetched by the page itself, so under its content security policy.
    const answers = await page.evaluate(async () => {
      const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href;
      const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
      const get = async (url: string) => {
        const response = await fetch(url);
        return { status: response.status, type: response.headers.get("content-type"), body: await response.text() };
      };
      return { icon: await get(icon), manifest: await get(manifest) };
    });
    expect(answers.icon).toMatchObject({ status: 200, type: "image/svg+xml" });
    expect(answers.manifest).toMatchObject({ status: 200, type: "application/manifest+json; charset=utf-8" });
    expect(JSON.parse(answers.manifest.body)).toMatchObject({ start_url: "/", display: "standalone" });
    // From outside the page: while the fixture routes requests, Playwright fails any page request
    // for /favicon.ico ("Failed to fetch"), whatever the server answers.
    expect((await page.request.get("/favicon.ico")).status()).toBe(204);

    // The icon is a real image the browser can draw, not just a file that downloads.
    const size = await page.evaluate(async () => {
      const image = new Image();
      image.src = "/favicon.svg";
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(size).toEqual([32, 32]);

    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
  });
}

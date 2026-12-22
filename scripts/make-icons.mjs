/**
 * Draws web/favicon.svg into the PNG icons of the web app manifest, which Android needs to install
 * the planner as an app. Run it after changing the SVG, and commit what it writes:
 *
 *   npm run icons          # PLAYWRIGHT_CHANNEL=msedge (or chrome) to use an installed browser
 *
 * It uses the browser the page's tests already need, so the SVG stays the only drawing.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const WEB = join(import.meta.dirname, "..", "web");

/**
 * A maskable icon is cut to the launcher's shape (a circle, a drop...): only a circle of 80% of its
 * width is sure to stay. In the SVG the end stops reach the edge of a circle as wide as the icon.
 */
const SAFE = 0.78;

const ICONS = [
  { file: "icon-192.png", size: 192 },
  { file: "icon-512.png", size: 512 },
  { file: "icon-maskable-512.png", size: 512, maskable: true },
];

const svg = await readFile(join(WEB, "favicon.svg"), "utf8");
const background = /<rect [^>]*fill="(#[0-9a-f]{6})"/i.exec(svg)?.[1];
if (!background) throw new Error("web/favicon.svg has no <rect> with a fill to extend to a maskable icon's edges");

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
try {
  const page = await browser.newPage();
  for (const { file, size, maskable } of ICONS) {
    const drawn = maskable ? 2 * Math.round((size * SAFE) / 2) : size;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>
      body { margin: 0; height: 100vh; display: grid; place-items: center; ${maskable ? `background: ${background}` : ""} }
      svg { display: block; width: ${drawn}px; height: ${drawn}px }
    </style>${svg}`);
    await page.screenshot({ path: join(WEB, file), omitBackground: true });
    console.log(`web/${file}: ${size} x ${size}`);
  }
} finally {
  await browser.close();
}

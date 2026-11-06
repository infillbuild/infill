// Draws the hero's poster (src/assets/hero-poster.webp) from the real scene: the frame reduced motion shows, on the page's
// own background, at twice its size on a wide screen. Run it again when the first model or the scene's look changes, against
// a server showing the site, and put the size and caption it prints into HeroPrint.tsx. Needs Chrome and cwebp.
//   INFILL_SITE=1 npm start
//   node apps/site/scripts/hero-poster.mjs [http://localhost:7777]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://localhost:7777";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/assets/hero-poster.webp");
const png = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hero-poster-")), "poster.png");

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1350, height: 940 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
await page.goto(base);
const canvas = page.locator("figure canvas").first();
await page.waitForFunction(() => document.querySelector("figure canvas")?.dataset.ready === "true");
// The scene alone: no crop marks, no layer label, and not the old poster. A frame for the scene to settle.
await page.addStyleTag({ content: ".crop-marks::before, .crop-marks::after { display: none } .crop-marks > div, .crop-marks > img { visibility: hidden }" });
await page.waitForTimeout(500);
await canvas.screenshot({ path: png });
const box = await canvas.boundingBox();
const readout = await page.locator("figure").first().locator("figcaption > div > span").last().textContent();
await browser.close();

execFileSync("cwebp", ["-quiet", "-lossless", "-z", "9", png, "-o", out]);
console.log(`${out}: ${fs.statSync(out).size} bytes`);
console.log(`POSTER_WIDTH = ${Math.round(box.width * 2)}, POSTER_HEIGHT = ${Math.round(box.height * 2)}, POSTER_READOUT = "${readout}"`);

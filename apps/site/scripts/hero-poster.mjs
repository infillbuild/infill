// Draws the hero's posters (src/assets/hero-poster*.webp) and the share image's picture (src/og/scene.png) from the real
// scene: the frame reduced motion shows, on the page's own background. The posters are at twice their size on a wide screen
// and on a phone; the share image shows its picture at its actual size, so that's at 1x. Rendered rather than resized, because shrinking the
// dither blurs its dots to grey, and near-lossless because the dots stay crisp and the background stays exact (a shifted
// background would show as a box around the picture) while lines' soft edges compress far better. Run it again when the
// first model or the scene's look changes, against a server showing the site, and put the sizes and caption it prints into
// HeroPrint.tsx. Needs Chrome and cwebp.
//   INFILL_SITE=1 npm start
//   node apps/site/scripts/hero-poster.mjs [http://localhost:7777]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://localhost:7777";
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hero-poster-"));
const POSTERS = [
    { file: "assets/hero-poster.webp", viewport: { width: 1350, height: 940 }, scale: 2 },
    { file: "assets/hero-poster-phone.webp", viewport: { width: 430, height: 932 }, scale: 2 },
    { file: "og/scene.png", viewport: { width: 1350, height: 940 }, scale: 1 },
];

const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const { file, viewport, scale } of POSTERS) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale, reducedMotion: "reduce" });
    await page.goto(base);
    const canvas = page.locator("figure canvas").first();
    await page.waitForFunction(() => document.querySelector("figure canvas")?.dataset.ready === "true");
    // The scene alone: no crop marks, no layer label, and not the old poster. A frame for the scene to settle.
    await page.addStyleTag({ content: ".crop-marks::before, .crop-marks::after { display: none } .crop-marks > :not(canvas) { visibility: hidden }" });
    await page.waitForTimeout(500);
    const png = path.join(tmp, `${path.basename(file)}.png`);
    await canvas.screenshot({ path: png });
    const readout = await page.locator("figure").first().locator("figcaption > div > span").last().textContent();
    await page.close();

    const out = path.join(src, file);
    if (file.endsWith(".png")) fs.copyFileSync(png, out);
    else execFileSync("cwebp", ["-quiet", "-z", "9", "-near_lossless", "10", png, "-o", out]);
    const header = fs.readFileSync(png);
    console.log(`${file}: ${fs.statSync(out).size} bytes, ${header.readUInt32BE(16)} x ${header.readUInt32BE(20)}, caption "${readout}"`);
}
await browser.close();

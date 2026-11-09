// Draws the header's logo, the website's (apps/site: the mark and the logotype, side by side), as the PNG the emails show:
// Gmail and Outlook show no SVG. Three times its size in the email for sharp screens, on the page's background rather
// than transparent, so a client that darkens the email keeps the ink letters readable.
//   npm run logo -w @infill/emails     writes apps/web/public/email/logo.png, served at /email/logo.png
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { hex, light } from "@infill/ui/tokens";
import { LETTERS, LETTERS_VIEWBOX } from "../../../apps/site/src/logotype.ts";
import { LOGO } from "../src/components/logo.ts";

const markSvg = fs.readFileSync(fileURLToPath(new URL("../../../apps/site/src/assets/logo.svg", import.meta.url)), "utf8");
const mark = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(markSvg)?.[1];
if (!mark) throw new Error("No mark in apps/site/src/assets/logo.svg");

// As in the site's header: the 22px mark, 8px apart, then the 17px-high logotype, centered on it.
const [lx, ly, lw, lh] = LETTERS_VIEWBOX.split(" ").map(Number) as [number, number, number, number];
const letterHeight = 17;
const letterWidth = (lw / lh) * letterHeight;
const width = 22 + 8 + letterWidth;
if (Math.abs(width - LOGO.width) > 0.5) throw new Error(`The logo is ${width}px wide now: set LOGO.width in src/components/logo.ts`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO.width}" height="${LOGO.height}" viewBox="0 0 ${LOGO.width} ${LOGO.height}">
    <rect width="100%" height="100%" fill="${hex(light.background)}"/>
    <svg x="0" y="0" width="22" height="22" viewBox="5 5 22 22">${mark}</svg>
    <svg x="30" y="${(22 - letterHeight) / 2}" width="${letterWidth}" height="${letterHeight}" viewBox="${lx} ${ly} ${lw} ${lh}">
        <path d="${LETTERS}" fill="${hex(light.foreground)}"/>
    </svg>
</svg>`;

const png = new Resvg(svg, { fitTo: { mode: "zoom", value: 3 } }).render().asPng();
const target = fileURLToPath(new URL("../../../apps/web/public/email/logo.png", import.meta.url));
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, png);
console.log(`Wrote ${target}`);

// Draws the mark as a square PNG, for the places that list Infill and show no SVG: MCP registries and connector
// directories (server.json names it), and the plugin package (plugin/). On the page's background rather than
// transparent, with room around the mark, so it reads on a light or a dark listing and survives being cropped to a
// rounded square.
//   npm run icon -w @infill/site     writes apps/web/public/icon-512.png (served at /icon-512.png) and plugin/assets/icon.png
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { hex, light } from "@infill/ui/tokens";

const SIZE = 512;
/** How much of the square the mark fills. */
const MARK = 0.6;

const markSvg = fs.readFileSync(fileURLToPath(new URL("../src/assets/logo.svg", import.meta.url)), "utf8");
const viewBox = /viewBox="([^"]*)"/.exec(markSvg)?.[1];
const mark = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(markSvg)?.[1];
if (!mark || !viewBox) throw new Error("No mark in apps/site/src/assets/logo.svg");

const side = SIZE * MARK;
const inset = (SIZE - side) / 2;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
    <rect width="100%" height="100%" fill="${hex(light.background)}"/>
    <svg x="${inset}" y="${inset}" width="${side}" height="${side}" viewBox="${viewBox}">${mark}</svg>
</svg>`;

const png = new Resvg(svg).render().asPng();
// The plugin package has to carry its own copy: a ZIP can't point outside itself.
for (const to of [`../../web/public/icon-${SIZE}.png`, "../../../plugin/assets/icon.png"]) {
    const target = fileURLToPath(new URL(to, import.meta.url));
    fs.writeFileSync(target, png);
    console.log(`Wrote ${target}`);
}

// Writes src/styles/tokens.css from src/tokens.ts, the one place the brand values are kept.
//   npm run tokens              rewrite the file
//   npm run tokens -- --check   fail if it's out of date (part of `npm run typecheck`)
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { dark, fonts, light, radius } from "../src/tokens.ts";

const target = fileURLToPath(new URL("../src/styles/tokens.css", import.meta.url));
const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const block = (selector: string, vars: Record<string, string>) =>
    `${selector} {\n${Object.entries(vars)
        .map(([k, v]) => `    --${kebab(k)}: ${v};`)
        .join("\n")}\n}\n`;

const darkOnly = Object.fromEntries(Object.entries(dark).filter(([k, v]) => light[k as keyof typeof light] !== v));
const css = [
    "/* Generated from ../tokens.ts by `npm run tokens`. Change the values there, not here. */\n",
    block(":root", { ...light, radius, typefaceSans: fonts.sans, typefaceMono: fonts.mono }),
    block(".dark", darkOnly),
].join("\n");

if (process.argv.includes("--check")) {
    if (fs.readFileSync(target, "utf8") !== css) {
        console.error(`${target} is out of date with packages/ui/src/tokens.ts. Run: npm run tokens`);
        process.exit(1);
    }
} else {
    fs.writeFileSync(target, css);
    console.log(`Wrote ${target}`);
}

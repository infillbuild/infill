// The brand's Tailwind theme for emails: the same color, font and radius names as the app and the website (packages/ui's
// theme.css), so a template says `bg-card text-muted-foreground border-border` like any other Infill page. Values come
// straight from tokens.ts, the light theme only (most clients ignore dark-mode styles or invert the page themselves), and
// as sRGB hex: no email client knows oklch, and none resolves CSS variables, so the utilities get the values inlined.
import { fonts, hex, light, radius } from "@infill/ui/tokens";

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Geist where the reader has it (Apple Mail shows the system font otherwise); the token stack's own fallbacks are web
 * font names an email can't load, so after it come the system faces Geist's metrics are closest to.
 */
const sans = `Geist, ${fonts.sans}`;
const mono = `"Geist Mono", ${fonts.mono}`;

export const theme = `@theme {
${Object.entries(light)
    .map(([name, value]) => `    --color-${kebab(name)}: ${hex(value)};`)
    .join("\n")}
    --font-sans: ${sans};
    --font-mono: ${mono};
    --radius-sm: ${radius};
    --radius-md: ${radius};
    --radius-lg: ${radius};
    --radius-xl: ${radius};
}`;

/** For the few places that can't take a class: the `<Body>`'s fallback `bgcolor` and the logo's alt text color. */
export const colors = Object.fromEntries(Object.entries(light).map(([name, value]) => [name, hex(value)])) as Record<keyof typeof light, string>;

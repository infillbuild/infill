/**
 * Infill's brand values, shared by the website and the app: a drawing sheet's cool greys and hairline rules, ink, one
 * blue, and the agent's dark terminal. Names follow shadcn's; Infill's own are brand, brandText, node, term*, success
 * and warning.
 *
 * This is the one place to change them. The CSS variables in styles/tokens.css are generated from it (`npm run tokens`;
 * the typecheck fails while that file is out of date), and code that can't read CSS, like the three.js scenes, the
 * share images and Monaco's theme, imports these directly, through `hex()` where it needs sRGB hex.
 */

const ink = "#15181c";
const paper = "#e6e9ec";
const blue = "oklch(0.62 0.17 258)";
const blueOnDark = "oklch(0.68 0.15 258)";

export const light = {
    background: "#eef0f2",
    foreground: ink,
    card: "#f6f7f8",
    cardForeground: ink,
    popover: "#f6f7f8",
    popoverForeground: ink,
    muted: "#e3e6e9",
    mutedForeground: "#5b636e",
    border: "#cdd2d8",
    input: "#cdd2d8",
    ring: blue,
    primary: ink,
    primaryForeground: "#f6f7f8",
    secondary: "#e3e6e9",
    secondaryForeground: ink,
    /** shadcn's accent: the subtle background of hovered and highlighted items. The blue is `brand`. */
    accent: "#e3e6e9",
    accentForeground: ink,
    destructive: "oklch(0.577 0.245 27.325)",
    brand: blue,
    /** The blue for small text: `brand` is only 3.4:1 on the panels, this one is 4.8:1. */
    brandText: "oklch(0.54 0.17 258)",
    /** The square nodes where rules cross. */
    node: "#9aa2ad",
    /** The agent's terminal: dark in both themes. */
    term: "#0b0d10",
    termInk: paper,
    termRule: "#2a3038",
    success: "oklch(0.6 0.13 158)",
    warning: "oklch(0.68 0.15 70)",
};

/** The app's dark theme, and the website's dark band (the agent section). */
export const dark: typeof light = {
    ...light,
    background: "#111418",
    foreground: paper,
    card: "#15191e",
    cardForeground: paper,
    popover: "#15191e",
    popoverForeground: paper,
    muted: "#20252b",
    mutedForeground: "#8a929c",
    border: "#2a3038",
    input: "#2a3038",
    ring: blueOnDark,
    primary: paper,
    primaryForeground: "#111418",
    secondary: "#20252b",
    secondaryForeground: paper,
    accent: "#20252b",
    accentForeground: paper,
    destructive: "oklch(0.704 0.191 22.216)",
    brand: blueOnDark,
    brandText: blueOnDark,
    node: "#4a525c",
    success: "oklch(0.7 0.13 158)",
    warning: "oklch(0.78 0.14 75)",
};

export const fonts = {
    sans: '"Geist Variable", "Geist Fallback", "Geist Fallback Android", "Helvetica Neue", Arial, sans-serif',
    mono: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace',
};

/** Square corners everywhere. */
export const radius = "0px";

/** A token as sRGB hex, for code that can't take oklch (three.js colors, satori, Monaco). */
export function hex(color: string): string {
    if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
    const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(color);
    if (!m) throw new Error(`Not a color hex() knows: ${color}`);
    const [L, C, h] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
    const a = C * Math.cos(h);
    const b = C * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const linear = [
        4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
    ];
    const encode = (x: number) => {
        const c = Math.min(1, Math.max(0, x));
        return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    };
    return `#${linear
        .map((x) =>
            Math.round(encode(x) * 255)
                .toString(16)
                .padStart(2, "0"),
        )
        .join("")}`;
}

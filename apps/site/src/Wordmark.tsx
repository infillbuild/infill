import { useState, useSyncExternalStore } from "react";
import { LETTERS } from "./logotype";

// Real slicer infill patterns, one at a time, filling the closing wordmark.
const PATTERNS = [
    { id: "gyroid", name: "Gyroid", density: "15%" },
    { id: "honeycomb", name: "Honeycomb", density: "20%" },
    { id: "grid", name: "Grid", density: "15%" },
    { id: "triangles", name: "Triangles", density: "20%" },
    { id: "lines", name: "Lines", density: "10%" },
] as const;

/** Into the 1000-wide drawing the patterns are sized for. */
const FIT = "scale(1.3736)"; // 728 wide → 1000

/** The pattern this page load starts on, picked once in the browser. The server picks none: just the outline. */
const PAGE_PICK = typeof window === "undefined" ? null : Math.floor(Math.random() * PATTERNS.length);
const noChanges = () => () => {};
/** How the infill patterns' lines are drawn. */
const PATTERN_LINE = "fill-none stroke-foreground stroke-[1.6]";

/**
 * The closing wordmark, cropped by the bottom of the page, filled with an infill pattern: a random one per page load, then
 * the next one on each click. The server renders it unfilled, so the page never shows one pattern and then another.
 */
export function Wordmark() {
    const start = useSyncExternalStore(
        noChanges,
        () => PAGE_PICK,
        () => null,
    );
    const [clicks, setClicks] = useState(0);
    const pattern = start === null ? null : (PATTERNS[(start + clicks) % PATTERNS.length] ?? PATTERNS[0]);
    const next = start === null ? null : (PATTERNS[(start + clicks + 1) % PATTERNS.length] ?? PATTERNS[0]);

    return (
        <button
            type="button"
            className="-mx-gutter grid w-[calc(100%+2*var(--spacing-gutter))] cursor-pointer gap-1.5 border-0 bg-transparent px-gutter text-left"
            aria-label={
                pattern && next ? `Infill, filled with ${pattern.name.toLowerCase()} at ${pattern.density}. Show ${next.name.toLowerCase()} instead.` : "Infill"
            }
            onClick={() => setClicks((c) => c + 1)}
        >
            <span
                className="flex justify-between border-b border-border pb-2 font-mono text-[11px] font-medium tracking-[0.08em] text-muted-foreground"
                aria-hidden="true"
            >
                <span>INFILL</span>
                <span>{pattern && `${pattern.name.toUpperCase()} · ${pattern.density}`}</span>
            </span>
            <svg viewBox="0 0 1000 330" aria-hidden="true" className="block h-auto w-full">
                <defs>
                    <pattern id="wm-grid" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <path d="M0 0H22M0 0V22" className={PATTERN_LINE} />
                    </pattern>
                    <pattern id="wm-gyroid" width="40" height="40" patternUnits="userSpaceOnUse">
                        <path d="M0 20 C10 4 10 4 20 20 S30 36 40 20 M20 0 C4 10 4 10 20 20 S36 30 20 40" className={PATTERN_LINE} />
                    </pattern>
                    <pattern id="wm-honeycomb" width="20" height="34.64" patternUnits="userSpaceOnUse">
                        <path d="M10 0 L20 5.77 V17.32 L10 23.09 L0 17.32 V5.77 Z M10 23.09 V34.64" className={PATTERN_LINE} />
                    </pattern>
                    <pattern id="wm-triangles" width="24" height="41.57" patternUnits="userSpaceOnUse">
                        <path
                            d="M0 0 H24 M0 20.78 H24 M0 41.57 H24 M0 41.57 L24 0 M-12 20.78 L0 0 M12 41.57 L36 0 M0 0 L24 41.57 M-12 20.78 L0 41.57 M12 0 L36 41.57"
                            className={PATTERN_LINE}
                        />
                    </pattern>
                    <pattern id="wm-lines" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                        <path d="M0 0H14" className={PATTERN_LINE} />
                    </pattern>
                    {/* Everything outside the letters: the outline is drawn at twice its width and only its outer half
                        shows, so it follows the letters' joint outside, like a print's outer wall, with no crossings
                        where letters or a glyph's own contours overlap. */}
                    <mask id="wm-outside" maskUnits="userSpaceOnUse" x="-50" y="-50" width="1100" height="480">
                        <rect x="-50" y="-50" width="1100" height="480" fill="white" />
                        <path d={LETTERS} transform={FIT} fill="black" />
                    </mask>
                    <clipPath id="wm-clip">
                        <path d={LETTERS} transform={FIT} />
                    </clipPath>
                </defs>
                <g clipPath="url(#wm-clip)">{pattern && <rect width="1000" height="480" fill={`url(#wm-${pattern.id})`} />}</g>
                <g mask="url(#wm-outside)">
                    {/* Scaled to 4 with the letters; half of it shows, the outer half (see the mask). */}
                    <path d={LETTERS} transform={FIT} className="fill-none stroke-foreground stroke-[2.9] [stroke-linejoin:round]" />
                </g>
            </svg>
        </button>
    );
}

import { useState } from "react";

// Real slicer infill patterns, one at a time, filling the closing wordmark.
const PATTERNS = [
    { id: "gyroid", name: "Gyroid", density: "15%" },
    { id: "honeycomb", name: "Honeycomb", density: "20%" },
    { id: "grid", name: "Grid", density: "15%" },
    { id: "triangles", name: "Triangles", density: "20%" },
    { id: "lines", name: "Lines", density: "10%" },
] as const;

/**
 * "infill" drawn as a logotype, in a 740 x 240 frame (cropped at the bottom by the page): stems 62 wide; the i dots, the
 * top of the f and the l's share one top line (y 10); the i stems, the n's flat-topped left stem and the f's crossbar
 * share the x-height (y 100), below the f's hook, whose end is as deep as the dots. No two letters touch, so the outer wall goes round each one.
 */
const LETTERS = [
    "M10 10H72V66H10Z M10 100H72V300H10Z", // i
    "M96 300V100H191A95 95 0 0 1 286 195V300H224V195A33 33 0 0 0 158 195V300Z", // n: a flat top running into the arch
    "M348 300V110A100 100 0 0 1 448 10H478V66H448A38 44 0 0 0 410 110V300Z M308 100H460V150H308Z", // f: the hook as deep as the dots
    "M500 10H562V66H500Z M500 100H562V300H500Z", // i
    "M584 10H646V300H584Z", // l
    "M668 10H730V300H668Z", // l
].join(" ");
/** Into the 1000-wide drawing the patterns are sized for. */
const FIT = "scale(1.3514)";

/** The closing wordmark, cropped by the bottom of the page, filled with an infill pattern; click it for the next one. */
export function Wordmark() {
    const [index, setIndex] = useState(0);
    const pattern = PATTERNS[index] ?? PATTERNS[0];
    const next = PATTERNS[(index + 1) % PATTERNS.length] ?? PATTERNS[0];

    return (
        <button
            type="button"
            className="wordmark"
            aria-label={`Infill, filled with ${pattern.name.toLowerCase()} at ${pattern.density}. Show ${next.name.toLowerCase()} instead.`}
            onClick={() => setIndex((i) => (i + 1) % PATTERNS.length)}
        >
            <span className="wordmark-label" aria-hidden="true">
                <span>INFILL</span>
                <span>
                    {pattern.name.toUpperCase()} · {pattern.density}
                </span>
            </span>
            <svg viewBox="0 0 1000 324" aria-hidden="true">
                <defs>
                    <pattern id="wm-grid" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <path d="M0 0H22M0 0V22" />
                    </pattern>
                    <pattern id="wm-gyroid" width="40" height="40" patternUnits="userSpaceOnUse">
                        <path d="M0 20 C10 4 10 4 20 20 S30 36 40 20 M20 0 C4 10 4 10 20 20 S36 30 20 40" />
                    </pattern>
                    <pattern id="wm-honeycomb" width="20" height="34.64" patternUnits="userSpaceOnUse">
                        <path d="M10 0 L20 5.77 V17.32 L10 23.09 L0 17.32 V5.77 Z M10 23.09 V34.64" />
                    </pattern>
                    <pattern id="wm-triangles" width="24" height="41.57" patternUnits="userSpaceOnUse">
                        <path d="M0 0 H24 M0 20.78 H24 M0 41.57 H24 M0 41.57 L24 0 M-12 20.78 L0 0 M12 41.57 L36 0 M0 0 L24 41.57 M-12 20.78 L0 41.57 M12 0 L36 41.57" />
                    </pattern>
                    <pattern id="wm-lines" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                        <path d="M0 0H14" />
                    </pattern>
                    {/* Everything outside the letters: the outline is drawn at twice its width and only its outer half
                        shows, so it follows the letters' joint outside, like a print's outer wall, with no crossings
                        where letters or a glyph's own contours overlap. */}
                    <mask id="wm-outside" maskUnits="userSpaceOnUse" x="-50" y="-50" width="1100" height="420">
                        <rect x="-50" y="-50" width="1100" height="420" fill="white" />
                        <path d={LETTERS} transform={FIT} fill="black" />
                    </mask>
                    <clipPath id="wm-clip">
                        <path d={LETTERS} transform={FIT} />
                    </clipPath>
                </defs>
                <g clipPath="url(#wm-clip)">
                    <rect width="1000" height="420" fill={`url(#wm-${pattern.id})`} />
                </g>
                <g mask="url(#wm-outside)">
                    <path d={LETTERS} transform={FIT} className="wordmark-outline" />
                </g>
            </svg>
        </button>
    );
}

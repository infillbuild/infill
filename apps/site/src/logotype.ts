/**
 * "infill" drawn as a logotype, 728 wide, from the top line (y 10) to the baseline (y 300), for the header and the
 * closing wordmark. Stems are 62 wide. The i dots, the top of the f and the l's share the top line; the i stems, the n's
 * flat-topped left stem and the f's crossbar share the x-height (y 100). The f's hook is as deep as the dots and ends in
 * line with its crossbar. Letters sit 28–30 apart at their closest points, so the wordmark's outer wall goes round each.
 */
export const LETTERS = [
    "M10 10H72V66H10Z M10 100H72V300H10Z", // i
    "M102 300V100H190A88 88 0 0 1 278 188V300H216V188A26 26 0 0 0 164 188V300Z", // n: a flat top running into the arch
    "M338 300V110A100 100 0 0 1 438 10H448V66H438A38 44 0 0 0 400 110V300Z M298 100H448V150H298Z", // f: hook and crossbar end in line
    "M476 10H538V66H476Z M476 100H538V300H476Z", // i
    "M566 10H628V300H566Z", // l
    "M656 10H718V300H656Z", // l
].join(" ");

/** The whole letters, top line to baseline (the closing wordmark crops them at the bottom instead). */
export const LETTERS_VIEWBOX = "10 10 708 290";

/** Real slicer infill patterns, for filling the wordmark: one tile of each, drawn for a wordmark 1000 wide. */
export const INFILL_PATTERNS = [
    { id: "gyroid", name: "Gyroid", density: "15%", width: 40, height: 40, d: "M0 20 C10 4 10 4 20 20 S30 36 40 20 M20 0 C4 10 4 10 20 20 S36 30 20 40" },
    { id: "honeycomb", name: "Honeycomb", density: "20%", width: 20, height: 34.64, d: "M10 0 L20 5.77 V17.32 L10 23.09 L0 17.32 V5.77 Z M10 23.09 V34.64" },
    { id: "grid", name: "Grid", density: "15%", width: 22, height: 22, rotate: 45, d: "M0 0H22M0 0V22" },
    {
        id: "triangles",
        name: "Triangles",
        density: "20%",
        width: 24,
        height: 41.57,
        d: "M0 0 H24 M0 20.78 H24 M0 41.57 H24 M0 41.57 L24 0 M-12 20.78 L0 0 M12 41.57 L36 0 M0 0 L24 41.57 M-12 20.78 L0 41.57 M12 0 L36 41.57",
    },
    { id: "lines", name: "Lines", density: "10%", width: 14, height: 14, rotate: -45, d: "M0 0H14" },
] as const;

export type InfillPatternId = (typeof INFILL_PATTERNS)[number]["id"];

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

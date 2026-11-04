/**
 * "infill" drawn as a logotype, 740 wide, from the top line (y 10) to the baseline (y 300), for the header and the
 * closing wordmark. Stems are 62 wide. The i dots, the top of the f and the l's share the top line; the i stems, the n's
 * flat-topped left stem and the f's crossbar share the x-height (y 100), below the f's hook, whose end is as deep as
 * the dots. No two letters touch, so the wordmark's outer wall goes round each one.
 */
export const LETTERS = [
    "M10 10H72V66H10Z M10 100H72V300H10Z", // i
    "M96 300V100H191A95 95 0 0 1 286 195V300H224V195A33 33 0 0 0 158 195V300Z", // n: a flat top running into the arch
    "M348 300V110A100 100 0 0 1 448 10H478V66H448A38 44 0 0 0 410 110V300Z M308 100H460V150H308Z", // f: the hook as deep as the dots
    "M500 10H562V66H500Z M500 100H562V300H500Z", // i
    "M584 10H646V300H584Z", // l
    "M668 10H730V300H668Z", // l
].join(" ");

/** The whole letters, top line to baseline (the closing wordmark crops them at the bottom instead). */
export const LETTERS_VIEWBOX = "10 10 720 290";

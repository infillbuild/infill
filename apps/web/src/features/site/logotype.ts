/**
 * "infill" drawn as a logotype, 698 wide, from the top line (y 10) to the baseline (y 300), for the header and the
 * closing wordmark. Stems are 62 wide. The i dots, the top of the f and the l's share the top line; the i stems, the n's
 * flat-topped left stem and the f's crossbar share the x-height (y 100). The f's hook is as deep as the dots and ends in
 * line with its crossbar. Letters sit 22–24 apart at their closest points, so the wordmark's outer wall goes round each.
 */
export const LETTERS = [
    "M10 10H72V66H10Z M10 100H72V300H10Z", // i
    "M96 300V100H184A88 88 0 0 1 272 188V300H210V188A26 26 0 0 0 158 188V300Z", // n: a flat top running into the arch
    "M326 300V110A100 100 0 0 1 426 10H436V66H426A38 44 0 0 0 388 110V300Z M286 100H436V150H286Z", // f: hook and crossbar end in line
    "M458 10H520V66H458Z M458 100H520V300H458Z", // i
    "M542 10H604V300H542Z", // l
    "M626 10H688V300H626Z", // l
].join(" ");

/** The whole letters, top line to baseline (the closing wordmark crops them at the bottom instead). */
export const LETTERS_VIEWBOX = "10 10 678 290";

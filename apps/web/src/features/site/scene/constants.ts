// Kept apart from print-scene.ts so the page can use them without pulling three.js into its own chunk.

/** mm per printed layer. */
export const LAYER_HEIGHT = 0.2;
/** Layer heights that mean "nothing printed yet (part not shown)" and "fully printed". */
export const NOTHING = -1e6;
export const EVERYTHING = 1e6;

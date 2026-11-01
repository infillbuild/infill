/** Apple platforms (macOS, iOS), from the browser. */
export const IS_APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The shortcut modifier as shown in labels: ⌘ on Apple platforms, Ctrl+ elsewhere. */
export const MOD_KEY = IS_APPLE ? "⌘" : "Ctrl+";

/** The shortcut modifier as shown in labels: ⌘ on Apple platforms, Ctrl+ elsewhere. */
export const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

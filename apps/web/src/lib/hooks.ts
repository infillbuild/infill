import { useEffect, useState, useSyncExternalStore } from "react";
import type { Theme } from "@infill/scene";

const DARK = "(prefers-color-scheme: dark)";

function subscribeTheme(onChange: () => void): () => void {
    const mql = matchMedia(DARK);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
}

/** Follows the OS color scheme and mirrors it onto <html class="dark"> (set before the first paint by the root route). */
export function useSystemTheme(): Theme {
    const theme = useSyncExternalStore<Theme>(
        subscribeTheme,
        () => (matchMedia(DARK).matches ? "dark" : "light"),
        () => "light",
    );
    useEffect(() => {
        document.documentElement.classList.toggle("dark", theme === "dark");
    }, [theme]);
    return theme;
}

/** Re-render periodically so relative timestamps stay fresh. */
export function useNow(intervalMs = 15000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(id);
    }, [intervalMs]);
    return now;
}

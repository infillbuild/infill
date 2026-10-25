// Per-browser UI preferences. Storage can be unavailable (private mode, blocked site data), so fail quietly.

export function readStored(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

export function writeStored(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        /* ignore */
    }
}

export const readFlag = (key: string) => readStored(key) === "1";
export const writeFlag = (key: string, value: boolean) => writeStored(key, value ? "1" : "0");

export const STORAGE_KEYS = {
    overhangs: "infill.overhangs",
    projectsView: "infill.projectsView",
    panelsHidden: "infill.panelsHidden",
};

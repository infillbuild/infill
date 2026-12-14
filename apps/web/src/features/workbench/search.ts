// Plain functions, not zod: the route tree (and so these) is in the bundle every page loads, the public site included.

const TABS = ["inspect", "requirements", "history"] as const;
type Tab = (typeof TABS)[number];

const tabOf = (value: unknown): Tab | undefined => TABS.find((tab) => tab === value);

/** The link page's search: just the inspector tab. */
export const linkSearch = (search: Record<string, unknown>): { tab?: Tab } => ({ tab: tabOf(search.tab) });

/** What's on screen, in the URL so back/forward and shared URLs work: the version (latest if absent) and the inspector tab. */
export const workbenchSearch = (search: Record<string, unknown>): { v?: number; tab?: Tab; from?: number; to?: number } => {
    const v = search.v;
    const { from, to } = search;
    const pair =
        typeof from === "number" && typeof to === "number" && Number.isSafeInteger(from) && Number.isSafeInteger(to) && from > 0 && to > 0 && from !== to
            ? { from, to }
            : {};
    return { ...pair, v: typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined, tab: tabOf(search.tab) };
};

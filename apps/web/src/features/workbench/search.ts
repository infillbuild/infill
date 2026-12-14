// Plain functions, not zod: the route tree (and so these) is in the bundle every page loads, the public site included.

const TABS = ["inspect", "requirements", "history"] as const;
type Tab = (typeof TABS)[number];

const tabOf = (value: unknown): Tab | undefined => TABS.find((tab) => tab === value);

/** The link page's search: just the inspector tab. */
export const linkSearch = (search: Record<string, unknown>): { tab?: Tab } => ({ tab: tabOf(search.tab) });

/** What's on screen, in the URL so back/forward and shared URLs work: the version (latest if absent) and the inspector tab. */
export const workbenchSearch = (search: Record<string, unknown>): { v?: number; tab?: Tab } => {
    const v = search.v;
    return { v: typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined, tab: tabOf(search.tab) };
};

import { create } from "zustand";
import type { BuildStatus, Person } from "@infill/schemas";

/** An agent's tool call, and the person whose agent it is. */
export type ActivityItem = { id: number; tool: string; detail: string; at: string; by: Person };
export type BuildState = BuildStatus;
type LiveState = {
    /** The WebSocket to the server is open. */
    connected: boolean;
    /** The project on screen in this tab, if any. */
    viewing: string | null;
    /** What the agent did, per project (the last 30 items). */
    activity: Record<string, ActivityItem[]>;
};

const NO_ACTIVITY: ActivityItem[] = [];
let activityId = 0;

/** What the server reports live, as it happens. Server data that can be refetched lives in the query cache instead. */
export const useLive = create<LiveState>()(() => ({ connected: false, viewing: null, activity: {} }));

export const live = {
    addActivity: (projectId: string, item: Omit<ActivityItem, "id">) =>
        useLive.setState((s) => ({ activity: { ...s.activity, [projectId]: [...(s.activity[projectId] ?? []).slice(-29), { ...item, id: ++activityId }] } })),
};

export const useActivity = (projectId: string) => useLive((s) => s.activity[projectId] ?? NO_ACTIVITY);

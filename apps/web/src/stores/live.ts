import { create } from "zustand";
import type { BuildError } from "@infill/schemas";

export type ActivityItem = { id: number; tool: string; detail: string; at: string };
export type BuildState = { state: "idle" } | { state: "building" } | { state: "failed"; error: BuildError | null };

type LiveState = {
    /** The WebSocket to the server is open. */
    connected: boolean;
    /** The project on screen in this tab, if any. */
    viewing: string | null;
    builds: Record<string, BuildState>;
    /** What the agent did, per project (the last 30 items). */
    activity: Record<string, ActivityItem[]>;
};

const IDLE: BuildState = { state: "idle" };
const NO_ACTIVITY: ActivityItem[] = [];
let activityId = 0;

/** What the server reports live, as it happens. Server data that can be refetched lives in the query cache instead. */
export const useLive = create<LiveState>()(() => ({ connected: false, viewing: null, builds: {}, activity: {} }));

export const live = {
    setBuild: (projectId: string, build: BuildState) => useLive.setState((s) => ({ builds: { ...s.builds, [projectId]: build } })),
    addActivity: (projectId: string, item: Omit<ActivityItem, "id">) =>
        useLive.setState((s) => ({ activity: { ...s.activity, [projectId]: [...(s.activity[projectId] ?? []).slice(-29), { ...item, id: ++activityId }] } })),
};

export const useBuildState = (projectId: string) => useLive((s) => s.builds[projectId] ?? IDLE);
export const useActivity = (projectId: string) => useLive((s) => s.activity[projectId] ?? NO_ACTIVITY);

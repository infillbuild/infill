import { queryOptions } from "@tanstack/react-query";
import type { ProjectSummary } from "@infill/schemas";
import { request } from "@/api/client";

export type AppState = {
    /** The project the agent works on. Shown in the sidebar; the browser never switches to it on its own. */
    agentProjectId: string | null;
    projects: ProjectSummary[];
    mcpUrl: string;
    slicerApp: string;
};

export const appStateQuery = queryOptions({
    queryKey: ["app"],
    queryFn: () => request<AppState>("GET", "/api/state"),
});

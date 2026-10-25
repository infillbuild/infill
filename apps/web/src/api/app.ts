import { queryOptions } from "@tanstack/react-query";
import type { ProjectListItem } from "@infill/schemas";
import { request } from "@/api/client";

export type AppState = {
    projects: ProjectListItem[];
    mcpUrl: string;
    slicerApp: string;
};

export const appStateQuery = queryOptions({
    queryKey: ["app"],
    queryFn: () => request<AppState>("GET", "/api/state"),
});

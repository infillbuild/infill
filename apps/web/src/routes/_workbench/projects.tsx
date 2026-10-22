import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { appStateQuery } from "@/api/app";
import { load } from "@/api/load";
import { Placeholder } from "@/components/Placeholder";
import { EmptyState } from "@/features/projects/EmptyState";
import { readStored, STORAGE_KEYS } from "@/lib/storage";

/** The workbench's home: the project last open in this browser, else the most recently changed one, else how to start. */
export const Route = createFileRoute("/_workbench/projects")({
    loader: async ({ context: { queryClient } }) => {
        const { projects } = await load(() => queryClient.query(appStateQuery));
        const last = readStored(STORAGE_KEYS.lastProject);
        const next = projects.find((p) => p.id === last) ?? projects.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        if (next) throw redirect({ to: "/p/$projectId", params: { projectId: next.id }, replace: true });
    },
    component: ProjectsHome,
});

function ProjectsHome() {
    const { data: app } = useSuspenseQuery(appStateQuery);
    if (app.projects.length === 0) return <EmptyState mcpUrl={app.mcpUrl} />;
    return <Placeholder title="No project open" description="Open a project from the list." className="bg-viewport" />;
}

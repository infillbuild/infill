import { createFileRoute, notFound } from "@tanstack/react-router";
import { ApiError } from "@/api/client";
import { load } from "@/api/load";
import { projectQuery } from "@/api/projects";
import { workbenchSearch } from "@/features/workbench/search";
import { NotFound } from "@/features/workbench/NotFound";
import { Workbench } from "@/features/workbench/Workbench";

export const Route = createFileRoute("/_workbench/p/$projectId")({
    validateSearch: workbenchSearch,
    loader: async ({ context: { queryClient }, params }) => {
        try {
            await load(() => queryClient.query(projectQuery(params.projectId)));
        } catch (err) {
            if (err instanceof ApiError && err.status === 404) throw notFound();
            throw err;
        }
    },
    component: ProjectPage,
    notFoundComponent: ProjectNotFound,
});

function ProjectPage() {
    const { projectId } = Route.useParams();
    const { v, tab, from, to } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <Workbench
            projectId={projectId}
            pair={from && to ? { from, to } : undefined}
            onCompare={(pair) => void navigate({ search: (s) => ({ ...s, from: pair?.from, to: pair?.to }), replace: !!from })}
            seq={v ?? null}
            tab={tab ?? "inspect"}
            link={null}
            onTabChange={(next) => void navigate({ search: (s) => ({ ...s, tab: next === "inspect" ? undefined : next }), replace: true })}
            onViewVersion={(seq) => void navigate({ search: (s) => ({ ...s, from: undefined, to: undefined, v: seq ?? undefined }) })}
        />
    );
}

function ProjectNotFound() {
    return <NotFound what="project" />;
}

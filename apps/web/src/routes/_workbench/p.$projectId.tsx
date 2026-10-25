import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { Placeholder } from "@/components/Placeholder";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/api/client";
import { load } from "@/api/load";
import { projectQuery } from "@/api/projects";
import { workbenchSearch } from "@/features/workbench/search";
import { Workbench } from "@/features/workbench/Workbench";

export const Route = createFileRoute("/_workbench/p/$projectId")({
    validateSearch: workbenchSearch,
    loader: async ({ context: { queryClient }, params }) => {
        try {
            await load(() => queryClient.query(projectQuery(params.projectId)));
        } catch (err) {
            if (err instanceof ApiError && (err.status === 404 || err.status === 400)) throw notFound();
            throw err;
        }
    },
    component: ProjectPage,
    notFoundComponent: ProjectNotFound,
});

function ProjectPage() {
    const { projectId } = Route.useParams();
    const { v, tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <Workbench
            projectId={projectId}
            seq={v ?? null}
            tab={tab ?? "inspect"}
            link={null}
            onTabChange={(next) => void navigate({ search: (s) => ({ ...s, tab: next === "inspect" ? undefined : next }), replace: true })}
            onViewVersion={(seq) => void navigate({ search: (s) => ({ ...s, v: seq ?? undefined }) })}
        />
    );
}

function ProjectNotFound() {
    return (
        <Placeholder title="Project not found" description="This project doesn't exist (any more)." className="bg-viewport">
            <Button size="sm" variant="outline" nativeButton={false} render={<Link to="/projects" />}>
                Open another project
            </Button>
        </Placeholder>
    );
}

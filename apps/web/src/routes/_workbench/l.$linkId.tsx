import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ApiError } from "@/api/client";
import { linkQuery } from "@/api/links";
import { load } from "@/api/load";
import { projectQuery } from "@/api/projects";
import { linkSearch } from "@/features/workbench/search";
import { NotFound } from "@/features/workbench/NotFound";
import { Workbench } from "@/features/workbench/Workbench";

/** A link someone copied (/l/<id>): its project and version, with the entities selected, seen from the link's camera. */
export const Route = createFileRoute("/_workbench/l/$linkId")({
    validateSearch: linkSearch,
    loader: async ({ context: { queryClient }, params }) => {
        try {
            const link = await load(() => queryClient.query(linkQuery(params.linkId)));
            await load(() => queryClient.query(projectQuery(link.projectId)));
        } catch (err) {
            if (err instanceof ApiError && err.status === 404) throw notFound();
            throw err;
        }
    },
    component: LinkPage,
    notFoundComponent: LinkNotFound,
});

function LinkPage() {
    const { linkId } = Route.useParams();
    const { tab } = Route.useSearch();
    const navigate = Route.useNavigate();
    const { data: link } = useSuspenseQuery(linkQuery(linkId));
    const project = { projectId: link.projectId };
    return (
        <Workbench
            projectId={link.projectId}
            seq={link.seq}
            tab={tab ?? "inspect"}
            link={link}
            onTabChange={(next) => void navigate({ search: { tab: next === "inspect" ? undefined : next }, replace: true })}
            // Another version, or closing the link, leaves the link for the project's own page.
            onViewVersion={(seq) => void navigate({ to: "/p/$projectId", params: project, search: { v: seq ?? undefined, tab } })}
            onCloseLink={() => void navigate({ to: "/p/$projectId", params: project, search: { v: link.seq, tab }, replace: true })}
        />
    );
}

function LinkNotFound() {
    return <NotFound what="link" />;
}

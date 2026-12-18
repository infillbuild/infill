import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { DOCS_HOME, DocsPage, docHead, findDoc } from "@infill/site";

// One page of the docs. A slug that names no page is a real 404, so a dead address doesn't look alive to a crawler.
export const Route = createFileRoute("/_site/docs/$slug")({
    beforeLoad: ({ params }) => {
        if (params.slug === DOCS_HOME) throw redirect({ to: "/docs", replace: true });
        if (!findDoc(params.slug)) throw notFound();
    },
    head: ({ params }) => {
        const doc = findDoc(params.slug);
        return doc ? docHead(doc) : {};
    },
    component: DocRoute,
});

function DocRoute() {
    const doc = findDoc(Route.useParams().slug);
    return doc ? <DocsPage doc={doc} /> : null;
}

import { createFileRoute, notFound } from "@tanstack/react-router";
import { DOCS_HOME, DocsPage, docHead, findDoc } from "@infill/site";

// The docs' first page, at /docs. The pages and their text are in apps/site/src/docs.
const home = () => {
    const doc = findDoc(DOCS_HOME);
    if (!doc) throw notFound();
    return doc;
};

export const Route = createFileRoute("/_site/docs/")({
    head: () => docHead(home()),
    component: () => <DocsPage doc={home()} />,
});

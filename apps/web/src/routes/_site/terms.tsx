import { createFileRoute } from "@tanstack/react-router";
import { PAGES, Terms } from "@infill/site";

export const Route = createFileRoute("/_site/terms")({
    head: () => ({ meta: [{ title: PAGES.terms.title }, { name: "description", content: PAGES.terms.description }] }),
    component: Terms,
});

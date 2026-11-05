import { createFileRoute } from "@tanstack/react-router";
import { PAGES, Privacy } from "@infill/site";

export const Route = createFileRoute("/_site/privacy")({
    head: () => ({ meta: [{ title: PAGES.privacy.title }, { name: "description", content: PAGES.privacy.description }] }),
    component: Privacy,
});

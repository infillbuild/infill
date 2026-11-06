import { createFileRoute } from "@tanstack/react-router";
import { Landing, pageHead, structuredData } from "@infill/site";

export const Route = createFileRoute("/_site/")({
    head: () => ({ ...pageHead("landing"), scripts: [structuredData()] }),
    component: Landing,
});

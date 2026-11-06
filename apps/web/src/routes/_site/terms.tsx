import { createFileRoute } from "@tanstack/react-router";
import { Terms, pageHead } from "@infill/site";

export const Route = createFileRoute("/_site/terms")({
    head: () => pageHead("terms"),
    component: Terms,
});

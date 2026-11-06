import { createFileRoute } from "@tanstack/react-router";
import { Privacy, pageHead } from "@infill/site";

export const Route = createFileRoute("/_site/privacy")({
    head: () => pageHead("privacy"),
    component: Privacy,
});

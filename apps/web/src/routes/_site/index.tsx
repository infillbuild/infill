import { createFileRoute } from "@tanstack/react-router";
import { Landing } from "@infill/site";

export const Route = createFileRoute("/_site/")({
    component: Landing,
});

import { createFileRoute } from "@tanstack/react-router";
import { Terms } from "@/features/site/legal/Terms";

export const Route = createFileRoute("/_site/terms")({
    head: () => ({ meta: [{ title: "Terms of service · Infill" }, { name: "description", content: "The terms for using Infill at infill.build." }] }),
    component: Terms,
});

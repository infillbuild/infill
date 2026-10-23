import { createFileRoute } from "@tanstack/react-router";
import { ProjectsPage } from "@/features/projects/ProjectsPage";

/** The home: every project as a card. Opening one is always the user's choice, never the agent's. */
export const Route = createFileRoute("/_workbench/projects")({
    component: ProjectsPage,
});

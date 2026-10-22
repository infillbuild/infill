import { createFileRoute, redirect } from "@tanstack/react-router";

// The workbench for now; the public landing page later.
export const Route = createFileRoute("/")({
    beforeLoad: () => {
        throw redirect({ to: "/projects", replace: true });
    },
});

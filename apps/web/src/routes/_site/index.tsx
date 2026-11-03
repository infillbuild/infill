import { createFileRoute } from "@tanstack/react-router";

// The landing page: a stand-in, without design or copy yet.
export const Route = createFileRoute("/_site/")({
    component: LandingPage,
});

function LandingPage() {
    return <h1>Infill</h1>;
}

import { createFileRoute, Link, Outlet } from "@tanstack/react-router";

// The public site (infill.build): server-rendered, unlike the workbench. A stand-in until the hosted app launches; it shares
// nothing with the workbench but the root, so it can move into an app of its own once it outgrows a few pages.
export const Route = createFileRoute("/_site")({
    component: SiteLayout,
});

function SiteLayout() {
    return (
        <div className="flex min-h-full flex-col">
            <header className="flex items-center justify-between px-6 py-4">
                <Link to="/">Infill</Link>
                <Link to="/projects">Open Infill</Link>
            </header>
            <main className="flex-1 px-6">
                <Outlet />
            </main>
        </div>
    );
}

import { createFileRoute, Link, Outlet, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";
import { LETTERS, LETTERS_VIEWBOX } from "@/features/site/logotype";
import siteCss from "@/features/site/site.css?url";

// The public site (infill.build): server-rendered, unlike the workbench. It shares nothing with the workbench but the
// root, so it can move into an app of its own once it outgrows a few pages. Only the hosted app shows it
// (INFILL_SITE=1); everywhere else its pages go to the projects.
export const Route = createFileRoute("/_site")({
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.site) throw redirect({ to: "/projects", replace: true });
    },
    head: () => ({
        meta: [
            { title: "Infill: if you can describe it, you can print it" },
            {
                name: "description",
                content: "Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.",
            },
        ],
        links: [{ rel: "stylesheet", href: siteCss }],
    }),
    component: SiteLayout,
});

function SiteLayout() {
    return (
        <div className="site">
            <header className="site-header outer">
                <div className="sheet">
                    <Link to="/" className="brand" aria-label="Infill">
                        <img src="/logo.svg" alt="" />
                        <svg viewBox={LETTERS_VIEWBOX} aria-hidden="true">
                            <path d={LETTERS} />
                        </svg>
                    </Link>
                    <nav className="site-nav" aria-label="Site">
                        <a href="/#how" className="hide-sm">
                            How it works
                        </a>
                        <a href="/#agent" className="hide-sm">
                            Your agent
                        </a>
                        <Link to="/projects">Sign in</Link>
                        <Link to="/projects" className="btn small">
                            Start making
                        </Link>
                    </nav>
                </div>
            </header>
            <main className="outer">
                <div className="sheet">
                    <Outlet />
                </div>
            </main>
            <footer className="site-footer outer">
                <div className="sheet">
                    <span>© Infill</span>
                    <span>Open source under the AGPL</span>
                </div>
            </footer>
        </div>
    );
}

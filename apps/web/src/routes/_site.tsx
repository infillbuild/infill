import { createFileRoute, Link, Outlet, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { load } from "@/api/load";
import { LETTERS, LETTERS_VIEWBOX } from "@/features/site/logotype";
import siteCss from "@/features/site/site.css?url";

/** Infill's source, linked from the header and footer like most open source products. */
const REPO_URL = "https://github.com/infillbuild/infill";
/** The GitHub mark (Octicons, MIT). */
const GITHUB_MARK =
    "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z";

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
                        <a href={REPO_URL} className="github" aria-label="Infill on GitHub (opens in a new tab)" target="_blank" rel="noopener noreferrer">
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d={GITHUB_MARK} />
                            </svg>
                            <span>GitHub</span>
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
                    <nav className="footer-links" aria-label="Legal">
                        <Link to="/privacy">Privacy</Link>
                        <Link to="/terms">Terms</Link>
                        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
                            GitHub
                        </a>
                    </nav>
                </div>
            </footer>
        </div>
    );
}

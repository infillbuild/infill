import type { ReactNode } from "react";
import logo from "./assets/logo.svg?url";
import { LETTERS, LETTERS_VIEWBOX } from "./logotype";
import { buttonSmall, navLink, outer, sheet } from "./ui";

/** Infill's source, linked from the header and footer like most open source products. */
const REPO_URL = "https://github.com/infillbuild/infill";
/** The GitHub mark (Octicons, MIT). */
const GITHUB_MARK =
    "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z";

/** Where the app is: same origin for now, so "Sign in" and "Start making" are plain links to its pages. */
export const APP_URL = "/projects";

/** Every page of the site: the sticky header, the drawing sheet with the page in it, and the footer. */
export function SiteLayout({ children }: { children: ReactNode }) {
    return (
        <div className="min-h-full bg-ground font-sans text-base leading-[1.6] text-ink antialiased">
            <header className={`sticky top-[env(safe-area-inset-top,0px)] z-10 border-b border-rule bg-ground ${outer}`}>
                <div className={`${sheet} rail-nodes-bottom flex items-center justify-between gap-4 px-gutter py-3.5`}>
                    <a href="/" className="inline-flex items-center gap-2 text-ink no-underline" aria-label="Infill">
                        <img src={logo} alt="" className="size-[22px]" />
                        <svg viewBox={LETTERS_VIEWBOX} aria-hidden="true" className="block h-[17px] w-auto fill-current">
                            <path d={LETTERS} />
                        </svg>
                    </a>
                    <nav className="flex items-center gap-1" aria-label="Site">
                        <a
                            href={REPO_URL}
                            className={`${navLink} inline-flex items-center gap-[7px]`}
                            aria-label="Infill on GitHub (opens in a new tab)"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {/* The text's line height, so it's as tall as the other buttons. */}
                            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 fill-current">
                                <path d={GITHUB_MARK} />
                            </svg>
                            {/* The mark alone on phones, so the header stays on one line. */}
                            <span className="max-[560px]:hidden">GitHub</span>
                        </a>
                        <a href={APP_URL} className={navLink}>
                            Sign in
                        </a>
                        <a href={APP_URL} className={`${buttonSmall} ml-2`}>
                            Start making
                        </a>
                    </nav>
                </div>
            </header>
            <main className={outer}>
                <div className={sheet}>{children}</div>
            </main>
            <footer className={outer}>
                <div className={`${sheet} flex flex-wrap justify-between gap-3 border-t border-rule px-gutter py-[22px] text-[13px] text-muted`}>
                    <span>© Infill</span>
                    <nav className="flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Legal">
                        <a href="/privacy" className="no-underline hover:text-ink">
                            Privacy
                        </a>
                        <a href="/terms" className="no-underline hover:text-ink">
                            Terms
                        </a>
                        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="no-underline hover:text-ink">
                            GitHub
                        </a>
                    </nav>
                </div>
            </footer>
        </div>
    );
}

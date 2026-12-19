import type { ReactNode } from "react";
import logo from "./assets/logo.svg?url";
import { ButtonLink, Frame, GitHubIcon, Sheet, TextLink } from "./components";
import { LETTERS, LETTERS_VIEWBOX } from "./logotype";
import { REPO_URL, X_URL } from "./site-url";

/** Where the app is: same origin for now, so "Sign in" and "Start making" are plain links to its pages. */
export const APP_URL = "/projects";

/**
 * Every page of the site: the sticky header, the drawing sheet with the page in it, and the footer. `signedIn`: someone
 * is signed in to the app in this browser, so the header opens it instead of offering to sign in or start.
 */
export function SiteLayout({ signedIn = false, children }: { signedIn?: boolean; children: ReactNode }) {
    return (
        <div className="min-h-full bg-background font-sans text-base leading-[1.6] text-foreground antialiased">
            <Frame as="header" className="sticky top-[env(safe-area-inset-top,0px)] z-10 border-b border-border bg-background">
                <Sheet className="rail-nodes-bottom flex items-center justify-between gap-4 px-gutter py-3.5">
                    <a href="/" className="inline-flex items-center gap-2 text-foreground no-underline" aria-label="Infill">
                        <img src={logo} alt="" className="size-[22px]" />
                        <svg viewBox={LETTERS_VIEWBOX} aria-hidden="true" className="block h-[17px] w-auto fill-current">
                            <path d={LETTERS} />
                        </svg>
                    </a>
                    <nav className="flex items-center gap-1" aria-label="Site">
                        <ButtonLink variant="ghost" href="/docs" className="text-muted-foreground max-[560px]:px-2">
                            Docs
                        </ButtonLink>
                        <ButtonLink
                            variant="ghost"
                            href={REPO_URL}
                            external
                            className="gap-[7px] text-muted-foreground max-[560px]:px-2"
                            aria-label="Infill on GitHub (opens in a new tab)"
                        >
                            <GitHubIcon />
                            {/* The mark alone on phones, so the header stays on one line. */}
                            <span className="max-[560px]:hidden">GitHub</span>
                        </ButtonLink>
                        {signedIn ? (
                            <ButtonLink href={APP_URL} className="ml-2">
                                Open Infill
                            </ButtonLink>
                        ) : (
                            <>
                                <ButtonLink variant="ghost" href={APP_URL} className="text-muted-foreground max-[560px]:px-2">
                                    Sign in
                                </ButtonLink>
                                <ButtonLink href={APP_URL} className="ml-2">
                                    Start making
                                </ButtonLink>
                            </>
                        )}
                    </nav>
                </Sheet>
            </Frame>
            <Frame as="main">
                <Sheet>{children}</Sheet>
            </Frame>
            <Frame as="footer">
                <Sheet className="flex flex-wrap justify-between gap-3 border-t border-border px-gutter py-[22px] text-[13px] text-muted-foreground">
                    <span>© Infill</span>
                    <nav className="flex flex-wrap gap-x-5 gap-y-1.5" aria-label="Footer">
                        <TextLink href="/docs">Docs</TextLink>
                        <TextLink href="/privacy">Privacy</TextLink>
                        <TextLink href="/terms">Terms</TextLink>
                        <TextLink href={REPO_URL} external>
                            GitHub
                        </TextLink>
                        <TextLink href={X_URL} external>
                            X
                        </TextLink>
                    </nav>
                </Sheet>
            </Frame>
        </div>
    );
}

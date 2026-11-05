import { lazy, Suspense, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { ClientOnly, createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { readFlag } from "@/lib/storage";

// Set the theme class before the first paint, so dark mode never flashes light.
const THEME_SCRIPT = `document.documentElement.classList.toggle("dark", matchMedia("(prefers-color-scheme: dark)").matches)`;

// Router and query devtools in development, opt-in (their toggles sit over the inspector): localStorage["infill.devtools"] = "1".
const Devtools = import.meta.env.DEV ? lazy(() => import("@/components/Devtools")) : () => null;
const wantsDevtools = () => import.meta.env.DEV && readFlag("infill.devtools");

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    head: () => ({
        meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "Infill" }],
        // The app's stylesheet comes with the app's own routes (lib/app-styles.ts), so the website doesn't load it.
        links: [{ rel: "icon", type: "image/svg+xml", href: "/logo.svg" }],
    }),
    shellComponent: RootDocument,
    component: Root,
});

function RootDocument({ children }: { children: ReactNode }) {
    return (
        <html lang="en" suppressHydrationWarning>
            <head>
                <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
                <HeadContent />
            </head>
            <body>
                <div id="root">{children}</div>
                <Scripts />
            </body>
        </html>
    );
}

function Root() {
    return (
        <>
            {/* Tooltips wait for a deliberate hover (Base UI's default; shadcn's provider opens them instantly). Once one is open, the next opens right away. */}
            <TooltipProvider delay={600}>
                <Outlet />
            </TooltipProvider>
            {/* Above the stage, clear of its floating tool bar at the bottom. */}
            <Toaster position="top-center" offset={16} />
            <ClientOnly>{wantsDevtools() && <Suspense>{<Devtools />}</Suspense>}</ClientOnly>
        </>
    );
}

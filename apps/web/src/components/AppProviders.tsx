import type { ReactNode } from "react";
import { Toaster } from "@infill/ui/components/sonner";
import { TooltipProvider } from "@infill/ui/components/tooltip";

/** What the app's pages share: tooltips and toasts. Each app route brings it, so the public website doesn't load any of it. */
export function AppProviders({ children }: { children: ReactNode }) {
    return (
        <>
            {/* Tooltips wait for a deliberate hover (Base UI's default; shadcn's provider opens them instantly). Once one is open, the next opens right away. */}
            <TooltipProvider delay={600}>{children}</TooltipProvider>
            {/* Above the stage, clear of its floating tool bar at the bottom. */}
            <Toaster position="top-center" offset={16} />
        </>
    );
}

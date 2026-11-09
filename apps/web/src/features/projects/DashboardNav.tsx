import type { ReactNode } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { configQuery } from "@/api/app";
import { DefaultPrinterPicker } from "@/features/profile/PrinterPicker";
import { AccountMenu } from "@/features/projects/AccountMenu";

/**
 * The dashboard's sidebar, on the projects page and the account page: the logo, the way to the projects, and at the bottom
 * the printer new projects start with and who is signed in. `children` go above the links (the projects page's search).
 */
export function DashboardNav({ children }: { children?: ReactNode }) {
    const { data: config } = useSuspenseQuery(configQuery);
    return (
        <nav className="flex h-full w-60 shrink-0 flex-col gap-1 border-r bg-sidebar p-3" aria-label="Dashboard">
            <div className="mb-2 flex h-9 items-center gap-2 px-1.5">
                <img src="/logo.svg" alt="" className="size-5" />
                <span className="text-sm font-semibold tracking-tight">Infill</span>
            </div>
            {children}
            <Link to="/projects" className="flex h-8 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-muted data-[status=active]:bg-muted">
                <Clock className="size-4 text-muted-foreground" /> Recents
            </Link>
            <div className="mt-auto flex flex-col gap-2">
                <DefaultPrinterPicker />
                {config.signIn.required && <AccountMenu />}
            </div>
        </nav>
    );
}

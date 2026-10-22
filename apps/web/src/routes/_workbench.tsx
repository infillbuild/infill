import { createFileRoute, Outlet } from "@tanstack/react-router";
import { WithTooltip } from "@/components/WithTooltip";
import { Spinner } from "@/components/ui/spinner";
import { appStateQuery } from "@/api/app";
import { useServerEvents } from "@/api/events";
import { load } from "@/api/load";
import { profileQuery } from "@/api/profile";
import { PrinterPicker } from "@/features/profile/PrinterPicker";
import { ProjectList } from "@/features/projects/ProjectList";
import { useNow } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useLive } from "@/stores/live";

// The workbench needs the browser (three.js, Monaco, the WebSocket): it is never rendered on the server.
// Sign-in, once there is one, guards this layout.
export const Route = createFileRoute("/_workbench")({
    ssr: false,
    loader: ({ context: { queryClient } }) => Promise.all([load(() => queryClient.query(appStateQuery)), load(() => queryClient.query(profileQuery))]),
    pendingComponent: Connecting,
    component: WorkbenchLayout,
});

function WorkbenchLayout() {
    useServerEvents();
    const now = useNow();
    const connected = useLive((s) => s.connected);
    return (
        <div className="flex h-full">
            <nav className="flex h-full w-[232px] shrink-0 flex-col border-r bg-card">
                <div className="flex h-12 items-center gap-2 px-4">
                    <img src="/logo.svg" alt="" className="size-5" />
                    <span className="text-sm font-semibold tracking-tight">Infill</span>
                    <WithTooltip label={connected ? "Connected to server" : "Disconnected. Reconnecting…"} side="right">
                        <span
                            role="status"
                            aria-label={connected ? "Connected to server" : "Disconnected. Reconnecting…"}
                            className={cn("ml-auto size-1.5 rounded-full", connected ? "bg-success" : "animate-pulse bg-destructive")}
                        />
                    </WithTooltip>
                </div>
                <ProjectList now={now} />
                <PrinterPicker />
            </nav>
            <main className="flex min-w-0 flex-1 flex-col">
                <Outlet />
            </main>
        </div>
    );
}

function Connecting() {
    return (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Spinner className="mr-2 size-4" /> Connecting to Infill…
        </div>
    );
}

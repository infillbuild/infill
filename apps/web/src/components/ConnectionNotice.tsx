import { useEffect, useState } from "react";
import { Spinner } from "@infill/ui/components/spinner";
import { useLive } from "@/stores/live";

/** How long the live connection may be down before saying so. A server restart or a deploy usually reconnects sooner. */
const GRACE_MS = 3000;

/**
 * Says so when the live connection (the WebSocket that brings the agent's builds and activity) has been down for a
 * while. Nothing shows while it works: the browser reconnects by itself and then refetches everything.
 */
export function ConnectionNotice() {
    const connected = useLive((s) => s.connected);
    const [overdue, setOverdue] = useState(false);
    useEffect(() => {
        if (connected) return;
        const t = setTimeout(() => setOverdue(true), GRACE_MS);
        return () => {
            clearTimeout(t);
            setOverdue(false);
        };
    }, [connected]);
    if (connected || !overdue) return null;
    return (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-3">
            <div
                role="status"
                className="flex max-w-full items-center gap-2 rounded-xl border bg-card/95 px-3 py-2 text-xs shadow-lg shadow-black/5 backdrop-blur dark:shadow-black/40"
            >
                <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
                <span>
                    <span className="font-medium">Reconnecting to Infill…</span>{" "}
                    <span className="text-muted-foreground">Changes from the agent show up once it's back.</span>
                </span>
            </div>
        </div>
    );
}

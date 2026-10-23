import { WithTooltip } from "@/components/WithTooltip";
import { cn } from "@/lib/utils";
import { useLive } from "@/stores/live";

/** Whether the browser is connected to the Infill server (the WebSocket that carries live updates). */
export function ConnectionDot({ className }: { className?: string }) {
    const connected = useLive((s) => s.connected);
    return (
        <WithTooltip label={connected ? "Connected" : "Reconnecting…"} side="right">
            <span
                role="status"
                aria-label={connected ? "Connected to server" : "Disconnected. Reconnecting…"}
                className={cn("size-1.5 shrink-0 rounded-full", connected ? "bg-success" : "animate-pulse bg-destructive", className)}
            />
        </WithTooltip>
    );
}

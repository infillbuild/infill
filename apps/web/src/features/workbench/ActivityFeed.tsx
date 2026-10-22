import { AlertCircle, Loader2 } from "lucide-react";
import { cn, relativeTime } from "@/lib/utils";
import type { ActivityItem, BuildState } from "@/stores/live";

const TOOL_LABELS: Record<string, string> = {
    create_project: "Created project",
    open_project: "Opened project",
    str_replace: "Edited",
    insert: "Inserted into",
    create: "Wrote",
    undo_edit: "Undid edit in",
    build: "Building",
    revert: "Reverting to",
    export: "Exported",
    open_in_slicer: "Opened in",
    render: "Rendered",
    query: "Queried",
};

/** What the agent is doing, overlaid on the viewport. */
export function ActivityFeed({ items, build, now }: { items: ActivityItem[]; build: BuildState; now: number }) {
    const recent = items.slice(-5);
    return (
        <div className="pointer-events-none absolute top-3 right-3 flex w-80 max-w-[calc(100%-1.5rem)] flex-col items-end gap-1.5">
            {recent.map((item, i) => (
                <div
                    key={item.id}
                    className="flex max-w-full items-center gap-2 rounded-md border bg-card/85 px-2.5 py-1 text-xs shadow-sm backdrop-blur transition-opacity"
                    style={{ opacity: 0.45 + (0.55 * (i + 1)) / recent.length }}
                >
                    <span className="font-medium text-foreground/80">{TOOL_LABELS[item.tool] ?? item.tool}</span>
                    <span className="truncate text-muted-foreground">{item.detail}</span>
                    <span className="shrink-0 text-muted-foreground/60">{relativeTime(item.at, now)}</span>
                </div>
            ))}
            {build.state === "building" && (
                <div className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs font-medium shadow-sm">
                    <Loader2 className="size-3.5 animate-spin text-brand" /> Building…
                </div>
            )}
            {build.state === "failed" && (
                <div className="pointer-events-auto w-full rounded-md border border-destructive/30 bg-card px-3 py-2 text-xs shadow-sm">
                    <div className="flex items-center gap-1.5 font-medium text-destructive">
                        <AlertCircle className="size-3.5" /> Build failed
                        {build.error?.line && <span className="font-normal text-muted-foreground">line {build.error.line}</span>}
                    </div>
                    {build.error && (
                        <p className={cn("mt-1 font-mono text-[11px] leading-snug text-foreground/80")}>
                            {build.error.type}: {build.error.message}
                        </p>
                    )}
                    <p className="mt-1 text-muted-foreground">Showing the last good version.</p>
                </div>
            )}
        </div>
    );
}

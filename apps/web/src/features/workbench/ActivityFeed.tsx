import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { relativeTime } from "@/lib/utils";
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
                    <Spinner className="size-3.5 text-brand" /> Building…
                </div>
            )}
            {build.state === "failed" && (
                <Alert variant="destructive" className="pointer-events-auto border-destructive/30 px-3 py-2 text-xs shadow-sm">
                    <AlertCircle />
                    <AlertTitle>
                        Build failed
                        {build.error?.line && <span className="ml-1.5 font-normal text-muted-foreground">line {build.error.line}</span>}
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                        {build.error && (
                            <p className="font-mono text-[11px] leading-snug text-foreground/80">
                                {build.error.type}: {build.error.message}
                            </p>
                        )}
                        <p className="mt-1 text-muted-foreground">Showing the last good version.</p>
                    </AlertDescription>
                </Alert>
            )}
        </div>
    );
}

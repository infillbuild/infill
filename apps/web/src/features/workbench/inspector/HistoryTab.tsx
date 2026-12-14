import type { Pair } from "../Comparison";
import { useTimeline } from "@/api/projects";
import type { TimelineEntry } from "@infill/schemas";
import { Bot, RotateCcw, User } from "lucide-react";
import { Placeholder } from "@/components/Placeholder";
import { Badge } from "@infill/ui/components/badge";
import { Button } from "@infill/ui/components/button";
import { Spinner } from "@infill/ui/components/spinner";
import { cn, relativeTime } from "@/lib/utils";
import type { ActivityItem, BuildState } from "@/stores/live";

const TOOL_LABELS: Record<string, string> = {
    compare_versions: "Comparing versions",
    create_project: "Created project",
    get_project: "Read the project",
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

/** What the agent is doing now, then every version: click one to see it on the stage. */
export function HistoryTab({
    projectId,
    viewingSeq,
    onViewVersion,
    pair,
    onCompare,
    onRestore,
    locked,
    build,
    activity,
    now,
}: {
    projectId: string;
    viewingSeq: number | null;
    onViewVersion: (seq: number | null) => void;
    pair?: Pair;
    onCompare?: (pair: Pair) => void;
    onRestore: (seq: number) => void;
    /** The agent has unbuilt edits: restoring waits. */
    locked: boolean;
    build: BuildState;
    activity: ActivityItem[];
    now: number;
}) {
    const timeline = useTimeline(projectId);
    const versions = timeline.data?.pages.flat() ?? [];
    const recent = activity.slice(-4).toReversed();
    const status = build.state === "building" ? "Building…" : locked ? "The agent is mid-change" : null;
    return (
        <div className="p-2">
            {(status || recent.length > 0) && (
                <div className="mb-2 rounded-md bg-brand/8 px-2.5 py-2 text-xs">
                    {status && (
                        <p className="flex items-center gap-2 font-medium">
                            {build.state === "building" ? <Spinner className="size-3.5 text-brand" /> : <Bot className="size-3.5 text-brand" />}
                            {status}
                        </p>
                    )}
                    {recent.length > 0 && (
                        <ul className={cn("space-y-0.5", status && "mt-1.5")}>
                            {recent.map((item) => (
                                <li key={item.id} className="flex gap-1.5 text-muted-foreground">
                                    <span className="shrink-0 text-foreground/80">{TOOL_LABELS[item.tool] ?? item.tool}</span>
                                    <span className="min-w-0 truncate">{item.detail}</span>
                                    <span className="ml-auto shrink-0">{relativeTime(item.at, now)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
            {pair && <p className="mb-2 px-1 text-xs text-muted-foreground">Pick a version to compare with v{pair.to}.</p>}
            {timeline.isPending ? (
                <Spinner />
            ) : timeline.isError ? (
                <Button onClick={() => void timeline.refetch()}>Retry history</Button>
            ) : versions.length === 0 ? (
                <Placeholder title="No versions yet" className="h-auto py-10" />
            ) : (
                <VersionList
                    versions={versions}
                    viewingSeq={viewingSeq}
                    onViewVersion={onViewVersion}
                    pair={pair}
                    onCompare={onCompare}
                    onRestore={onRestore}
                    locked={locked}
                    now={now}
                />
            )}
            {timeline.hasNextPage && (
                <Button variant="outline" disabled={timeline.isFetchingNextPage} onClick={() => void timeline.fetchNextPage()}>
                    Older versions
                </Button>
            )}
        </div>
    );
}

function VersionList({
    versions,
    pair,
    onCompare,
    viewingSeq,
    onViewVersion,
    onRestore,
    locked,
    now,
}: {
    versions: TimelineEntry[];
    pair?: Pair;
    onCompare?: (pair: Pair) => void;
    viewingSeq: number | null;
    onViewVersion: (seq: number | null) => void;
    onRestore: (seq: number) => void;
    locked: boolean;
    now: number;
}) {
    const latest = versions[0]!.seq;
    return (
        <ul className="relative">
            {/* The thread behind the author marks. */}
            <span aria-hidden className="absolute top-4 bottom-4 left-[17px] w-px bg-border" />
            {versions.map((v) => {
                const side = pair?.from === v.seq ? "Before" : pair?.to === v.seq ? "After" : null;
                const active = pair ? !!side : (viewingSeq ?? latest) === v.seq;
                return (
                    <li key={v.seq} className="relative">
                        <button
                            type="button"
                            aria-current={active}
                            disabled={!!side}
                            onClick={() => (pair ? onCompare?.({ ...pair, from: v.seq }) : onViewVersion(v.seq === latest ? null : v.seq))}
                            className={cn(
                                "flex w-full gap-2.5 rounded-md px-1.5 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                                active && "bg-muted",
                            )}
                        >
                            <span
                                className={cn(
                                    "mt-0.5 flex size-5 shrink-0 items-center justify-center",
                                    v.author === "agent" ? "bg-brand/15 text-brand-text" : "bg-muted-foreground/15 text-muted-foreground",
                                )}
                            >
                                {v.author === "agent" ? <Bot className="size-3" aria-label="Agent" /> : <User className="size-3" aria-label="You" />}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="line-clamp-2 text-xs leading-snug">{v.summary}</span>
                                <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] font-medium text-muted-foreground">
                                    <span>v{v.seq}</span>
                                    <span aria-hidden>·</span>
                                    <span>{relativeTime(v.createdAt, now)}</span>
                                    {side && <Badge size="sm">{side}</Badge>}
                                    {v.seq === latest && (
                                        <Badge variant="brand" size="sm">
                                            Latest
                                        </Badge>
                                    )}
                                </span>
                            </span>
                        </button>
                        {!pair && active && onCompare && latest > 1 && (
                            <Button
                                variant="outline"
                                size="xs"
                                className="mt-1 mb-1.5 ml-9"
                                onClick={() => onCompare(v.seq === latest ? { from: v.seq - 1, to: v.seq } : { from: v.seq, to: latest })}
                            >
                                Compare with v{v.seq === latest ? v.seq - 1 : latest}
                            </Button>
                        )}
                        {active && v.seq !== latest && (
                            // Next to the row, not inside it: a button can't contain another button.
                            <Button
                                size="xs"
                                variant="outline"
                                className="mt-1 mb-1.5 ml-9"
                                disabled={locked}
                                title={locked ? "The agent is mid-change" : "Restore these files as a new version"}
                                onClick={() => onRestore(v.seq)}
                            >
                                <RotateCcw /> Restore v{v.seq}
                            </Button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

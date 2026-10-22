import type { VersionSummary } from "@infill/schemas";
import { Bot, RotateCcw, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, relativeTime } from "@/lib/utils";

export function HistoryTab({
    versions,
    viewingSeq,
    onViewVersion,
    onRestore,
    locked,
    now,
}: {
    versions: VersionSummary[];
    viewingSeq: number | null;
    onViewVersion: (seq: number | null) => void;
    onRestore: (seq: number) => void;
    locked: boolean;
    now: number;
}) {
    if (versions.length === 0) return <p className="px-4 py-6 text-sm text-muted-foreground">No versions yet.</p>;
    const latest = versions[0]!.seq;
    return (
        <ol className="px-2 pb-3">
            {versions.map((v) => {
                const active = (viewingSeq ?? latest) === v.seq;
                return (
                    <li key={v.seq}>
                        <div
                            role="button"
                            tabIndex={0}
                            aria-current={active}
                            onClick={() => onViewVersion(v.seq === latest ? null : v.seq)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    onViewVersion(v.seq === latest ? null : v.seq);
                                }
                            }}
                            className={cn(
                                "group flex w-full cursor-default gap-3 rounded-md px-2 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                                active ? "bg-muted" : "hover:bg-muted/60",
                            )}
                        >
                            <div className="flex flex-col items-center pt-0.5">
                                <span
                                    className={cn("flex size-5 items-center justify-center rounded-full border bg-card", active && "border-brand text-brand")}
                                >
                                    {v.author === "agent" ? <Bot className="size-3" /> : <User className="size-3" />}
                                </span>
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold tabular-nums">v{v.seq}</span>
                                    {v.seq === latest && <Badge variant="brand">latest</Badge>}
                                    <span className="ml-auto text-xs text-muted-foreground">{relativeTime(v.createdAt, now)}</span>
                                </div>
                                <p className="mt-0.5 text-sm leading-snug text-foreground/85">{v.summary}</p>
                                {active && v.seq !== latest && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="mt-1.5 h-6"
                                        disabled={locked}
                                        title={locked ? "The agent is mid-change" : "Restore these files as a new version"}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onRestore(v.seq);
                                        }}
                                    >
                                        <RotateCcw className="size-3" /> Restore v{v.seq}
                                    </Button>
                                )}
                            </div>
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}

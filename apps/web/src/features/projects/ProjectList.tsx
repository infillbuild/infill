import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ProjectSummary } from "@infill/schemas";
import { Bot, Trash2 } from "lucide-react";
import { appStateQuery } from "@/api/app";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@/components/ui/button";
import { DeleteProjectDialog } from "@/features/projects/DeleteProjectDialog";
import { cn, relativeTime } from "@/lib/utils";
import { useLive } from "@/stores/live";

/** The sidebar's project list. The project the agent works on carries a badge; opening it is up to the user. */
export function ProjectList({ now }: { now: number }) {
    const { data: app } = useSuspenseQuery(appStateQuery);
    const viewing = useLive((s) => s.viewing);
    const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);
    return (
        <>
            <div className="px-4 pt-2 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Projects</div>
            <ul className="min-h-0 flex-1 space-y-px overflow-y-auto px-2 pb-3">
                {app.projects.map((p) => (
                    <li key={p.id} className="group relative">
                        <Link
                            to="/p/$projectId"
                            params={{ projectId: p.id }}
                            className={cn(
                                "block w-full cursor-default rounded-md py-1.5 pr-8 pl-2 text-left transition-colors",
                                p.id === viewing ? "bg-muted" : "hover:bg-muted/60",
                            )}
                        >
                            <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium">{p.name}</span>
                                {p.id === app.agentProjectId && (
                                    <Bot className="size-3.5 shrink-0 text-brand" aria-label="The agent is working on this project" />
                                )}
                            </div>
                            <div className="text-xs text-muted-foreground tabular-nums">
                                {p.latestVersion ? `v${p.latestVersion}` : "no build"} · {relativeTime(p.updatedAt, now)}
                            </div>
                        </Link>
                        <WithTooltip label="Delete project" side="right">
                            <Button
                                variant="ghost"
                                size="icon-xs"
                                onClick={() => setPendingDelete(p)}
                                aria-label={`Delete ${p.name}`}
                                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-destructive/12 hover:text-destructive focus-visible:opacity-100"
                            >
                                <Trash2 />
                            </Button>
                        </WithTooltip>
                    </li>
                ))}
                {app.projects.length === 0 && <li className="px-2 py-1 text-sm text-muted-foreground">None yet</li>}
            </ul>
            <DeleteProjectDialog project={pendingDelete} onClose={() => setPendingDelete(null)} />
        </>
    );
}

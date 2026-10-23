import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ProjectDetail, VersionSummary } from "@infill/schemas";
import { ArrowLeft, Bot, ChevronDown, Download, ExternalLink, History, SlidersHorizontal, Trash2 } from "lucide-react";
import { appStateQuery } from "@/api/app";
import { ConnectionDot } from "@/components/ConnectionDot";
import { WithTooltip } from "@/components/WithTooltip";
import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { DeleteProjectDialog } from "@/features/projects/DeleteProjectDialog";
import type { Preview } from "@/features/workbench/store";
import { cn, relativeTime } from "@/lib/utils";

/**
 * The editor's top bar. Left: the way back, the project, the version on screen. Right: the agent when it works here,
 * and what leaves Infill (export, the slicer).
 */
export function EditorTopBar({
    project,
    shownVersion,
    viewingSeq,
    building,
    preview,
    onOpenHistory,
    exports,
    slicerName,
    slicerLabel,
    onOpenInSlicer,
    openingInSlicer,
    now,
}: {
    project: ProjectDetail;
    shownVersion: VersionSummary | null;
    viewingSeq: number | null;
    building: boolean;
    preview: Preview | null;
    onOpenHistory: () => void;
    exports: { label: string; href: string }[];
    slicerName: string;
    /** Which plate the slicer gets, when there are several. */
    slicerLabel?: string;
    onOpenInSlicer: () => void;
    openingInSlicer: boolean;
    now: number;
}) {
    const { data: app } = useSuspenseQuery(appStateQuery);
    const [deleting, setDeleting] = useState(false);
    const agentHere = app.agentProjectId === project.id;
    const recent = app.projects.filter((p) => p.id !== project.id).slice(0, 5);

    return (
        <header className="relative flex h-11 shrink-0 items-center gap-0.5 border-b bg-card px-2">
            <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="gap-1.5 px-1.5" aria-label="Main menu" />}>
                    <img src="/logo.svg" alt="" className="size-5" />
                    <ChevronDown className="size-3 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                    <DropdownMenuItem render={<Link to="/projects" />}>
                        <ArrowLeft /> All projects
                    </DropdownMenuItem>
                    {recent.length > 0 && (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuGroup>
                                <DropdownMenuLabel>Recent</DropdownMenuLabel>
                                {recent.map((p) => (
                                    <DropdownMenuItem key={p.id} render={<Link to="/p/$projectId" params={{ projectId: p.id }} />}>
                                        <span className="truncate">{p.name}</span>
                                        {p.id === app.agentProjectId && (
                                            <Bot className="ml-auto text-brand" aria-label="The agent is working on this project" />
                                        )}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuGroup>
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            <ConnectionDot className="mr-1.5" />

            <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="max-w-72 gap-1 px-2" />}>
                    <h1 className="truncate text-sm font-semibold">{project.name}</h1>
                    <ChevronDown className="size-3 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-52">
                    <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                        <Trash2 /> Delete project
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <DeleteProjectDialog project={deleting ? project : null} onClose={() => setDeleting(false)} />

            {shownVersion && (
                <WithTooltip label={shownVersion.summary} side="bottom">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={onOpenHistory}
                        aria-label={`Version history, showing v${shownVersion.seq}`}
                        className={cn("gap-1.5 px-2 text-xs font-normal text-muted-foreground", viewingSeq && "text-warning")}
                    >
                        {building ? <Spinner className="size-3.5" /> : <History className="size-3.5" />}
                        <span className={cn("font-mono", viewingSeq ? "text-warning" : "text-foreground")}>v{shownVersion.seq}</span>
                        <span>{relativeTime(shownVersion.createdAt, now)}</span>
                    </Button>
                </WithTooltip>
            )}
            {preview && (
                <WithTooltip label={preview.error ? preview.error.split(":")[0] : "Not saved until you release"} side="bottom">
                    <Badge variant={preview.error ? "danger" : "brand"} className="ml-1">
                        {preview.busy ? <Spinner className="size-3" /> : <SlidersHorizontal className="size-3" />}
                        Preview · {preview.name} = {String(preview.value)}
                        {preview.error && " · failed"}
                    </Badge>
                </WithTooltip>
            )}

            <div className="ml-auto flex items-center gap-1.5">
                {agentHere && (
                    <WithTooltip label={project.editLock ? "The agent is mid-change" : "The agent is working on this project"} side="bottom">
                        <Avatar size="sm" className="mr-1">
                            <AvatarFallback className="bg-brand/15 text-brand">
                                <Bot className="size-3.5" />
                            </AvatarFallback>
                            <AvatarBadge className={project.editLock || building ? "animate-pulse bg-warning" : "bg-success"} />
                        </Avatar>
                    </WithTooltip>
                )}
                {exports.length > 0 && (
                    <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                            <Download /> Export <ChevronDown className="size-3 text-muted-foreground" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                            {exports.map((e) => (
                                <DropdownMenuItem key={e.label} render={<a href={e.href} />}>
                                    {e.label}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
                {shownVersion && (
                    <WithTooltip label={slicerLabel} side="bottom">
                        <Button size="sm" onClick={onOpenInSlicer} disabled={openingInSlicer}>
                            {openingInSlicer ? <Spinner /> : <ExternalLink />}
                            Open in {slicerName}
                        </Button>
                    </WithTooltip>
                )}
            </div>
        </header>
    );
}

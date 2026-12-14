import type { Pair } from "./Comparison";
import { useWorkbench } from "./store";
import { CodeXml } from "lucide-react";
import { MOD_KEY } from "@/lib/platform";
// What used to be the editor's top bar, now inside the side panels so the stage gets the window's full height:
// the project on the left, sharing on top of the right, export at the bottom of the right.
import { useRef, useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ProjectDetail } from "@infill/schemas";
import { AlertTriangle, ArrowLeft, Check, ChevronDown, Download, ExternalLink, Link2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { projectListQuery, useRenameProject } from "@/api/projects";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@infill/ui/components/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@infill/ui/components/dropdown-menu";
import { Spinner } from "@infill/ui/components/spinner";
import { DeleteProjectDialog } from "@/features/projects/DeleteProjectDialog";

/** The top of the left panel: the way back and the project. As tall as the bar atop the right panel, so the two line up. */
export function ProjectHeader({ project }: { project: ProjectDetail }) {
    const { data: projects } = useSuspenseQuery(projectListQuery);
    const [deleting, setDeleting] = useState(false);
    const [renaming, setRenaming] = useState(false);
    // Picking Rename in the menu: the input takes the focus, so the menu must not hand it back to its button.
    const renameChosen = useRef(false);
    const recent = projects.filter((p) => p.id !== project.id).slice(0, 5);
    return (
        <header className="shrink-0 border-b px-1.5">
            <div className="flex h-11 items-center gap-0.5">
                <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Main menu" />}>
                        <img src="/logo.svg" alt="" className="size-5" />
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
                                        </DropdownMenuItem>
                                    ))}
                                </DropdownMenuGroup>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
                <ProjectName project={project} editing={renaming} onEditingChange={setRenaming} />
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={<Button variant="ghost" size="icon-xs" aria-label="Project menu" className="shrink-0 text-muted-foreground" />}
                    >
                        <ChevronDown />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                        align="end"
                        className="w-52"
                        finalFocus={() => {
                            const handBack = !renameChosen.current;
                            renameChosen.current = false;
                            return handBack;
                        }}
                    >
                        <DropdownMenuItem
                            onClick={() => {
                                renameChosen.current = true;
                                setRenaming(true);
                            }}
                        >
                            <Pencil /> Rename
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                            <Trash2 /> Delete project
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
            <DeleteProjectDialog project={deleting ? project : null} onClose={() => setDeleting(false)} />
        </header>
    );
}

/** The project's name; clicking it (or Rename in the menu) turns it into a field. Enter or leaving it saves, Esc cancels. */
function ProjectName({ project, editing, onEditingChange }: { project: ProjectDetail; editing: boolean; onEditingChange: (editing: boolean) => void }) {
    const rename = useRenameProject(project.id);
    const [draft, setDraft] = useState(project.name);
    // Until the rename comes back, the new name shows (not the old one for a moment).
    const shown = rename.isPending && rename.variables ? rename.variables : project.name;

    const start = () => {
        setDraft(project.name);
        onEditingChange(true);
    };
    const finish = (save: boolean) => {
        onEditingChange(false);
        const name = draft.trim();
        if (save && name && name !== project.name) rename.mutate(name);
    };

    if (editing) {
        return (
            <input
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- the user just asked to rename: typing goes here
                autoFocus
                aria-label="Project name"
                value={draft}
                maxLength={120}
                onChange={(e) => setDraft(e.target.value)}
                onFocus={(e) => e.target.select()}
                onBlur={() => finish(true)}
                onKeyDown={(e) => {
                    if (e.key === "Enter") finish(true);
                    if (e.key === "Escape") finish(false);
                }}
                className="h-7 min-w-0 flex-1 rounded-md border border-ring bg-background px-1.5 text-sm font-semibold ring-3 ring-ring/30 outline-none"
            />
        );
    }
    return (
        <h1 className="flex min-w-0 flex-1 text-sm font-semibold">
            <WithTooltip label="Rename" side="bottom">
                <button
                    type="button"
                    onClick={start}
                    className="h-7 min-w-0 truncate rounded-md px-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                    {shown}
                </button>
            </WithTooltip>
        </h1>
    );
}

/** The top of the right panel: sharing the project at the version on screen. */
export function ShareBar({ project, viewingSeq, pair }: { project: ProjectDetail; viewingSeq: number | null; pair?: Pair }) {
    const codeOpen = useWorkbench((s) => s.codeOpen);
    const setCodeOpen = useWorkbench((s) => s.setCodeOpen);
    const [copied, setCopied] = useState(false);
    const share = () => {
        const url = `${window.location.origin}/p/${project.id}${pair ? `?from=${pair.from}&to=${pair.to}` : viewingSeq ? `?v=${viewingSeq}` : ""}`;
        navigator.clipboard.writeText(url).then(
            () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
                toast.success(pair ? "Comparison link copied" : "Link to this project copied");
            },
            () => toast.error("The browser didn't allow copying the link."),
        );
    };
    return (
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
            <WithTooltip label={(codeOpen ? "Close" : "Open") + " code workspace · " + MOD_KEY + "E"} side="bottom">
                <Button
                    variant={codeOpen ? "secondary" : "ghost"}
                    size="xs"
                    className="ml-auto"
                    aria-expanded={codeOpen}
                    onClick={() => setCodeOpen(!codeOpen)}
                >
                    <CodeXml /> Code
                </Button>
            </WithTooltip>
            <WithTooltip label={pair ? "Copy comparison link" : viewingSeq ? `Copies a link to v${viewingSeq}` : "Copies a link to this project"} side="bottom">
                <Button variant="outline" size="xs" onClick={share}>
                    {copied ? <Check /> : <Link2 />}
                    Share
                </Button>
            </WithTooltip>
        </div>
    );
}

/** The bottom of the right panel: what leaves Infill. Bambu Studio, 3MF and STL take the displayed plate. STEP takes the assembly. */
export function ExportFooter({
    plateLabel,
    onOpenInSlicer,
    opening,
    downloads,
    tooBig,
}: {
    /** "plate 2 of 3" when there are several plates. */
    plateLabel: string | null;
    onOpenInSlicer: () => void;
    opening: boolean;
    downloads: { label: string; href: string }[];
    /** Parts too big for the printer: no plate holds them. */
    tooBig: string[];
}) {
    return (
        <div className="shrink-0 border-t p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium">Export</span>
                {plateLabel && <span className="text-muted-foreground">{plateLabel}</span>}
            </div>
            {tooBig.length > 0 && (
                <p className="mb-2 flex gap-1.5 text-xs text-muted-foreground">
                    <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
                    <span>
                        Not on any plate: {tooBig.join(", ")}, too big for the printer. Bambu Studio, 3MF and STL leave {tooBig.length === 1 ? "it" : "them"}{" "}
                        out; STEP has the whole assembly.
                    </span>
                </p>
            )}
            <Button className="w-full" onClick={onOpenInSlicer} disabled={opening}>
                {opening ? <Spinner /> : <ExternalLink />}
                Open in Bambu Studio
            </Button>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                {downloads.map((d) => (
                    <Button
                        key={d.label}
                        variant="outline"
                        size="sm"
                        nativeButton={false}
                        render={<a href={d.href} title={d.label === "STEP" ? "Entire assembly" : (plateLabel ?? undefined)} />}
                    >
                        <Download /> {d.label}
                    </Button>
                ))}
            </div>
        </div>
    );
}

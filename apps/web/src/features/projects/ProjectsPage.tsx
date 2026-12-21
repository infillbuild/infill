// The first of the two levels: every project as a card, the way to the editor, and where the agent and printer are set up.
import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { LatestBuild, ProjectListItem } from "@infill/schemas";
import { Bot, LayoutGrid, List, LogOut, MoreHorizontal, Search, Trash2, User, Users } from "lucide-react";
import { configQuery } from "@/api/app";
import { projectListQuery } from "@/api/projects";
import { Badge } from "@infill/ui/components/badge";
import { Button } from "@infill/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@infill/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@infill/ui/components/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { ToggleGroup, ToggleGroupItem } from "@infill/ui/components/toggle-group";
import { DashboardNav } from "@/features/projects/DashboardNav";
import { AgentSetup, AgentSetupCard } from "@/features/projects/AgentSetup";
import { DeleteProjectDialog } from "@/features/projects/DeleteProjectDialog";
import { LeaveProjectDialog } from "@/features/projects/LeaveProjectDialog";
import { useThumbnail } from "@/features/projects/thumbnail";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { readStored, STORAGE_KEYS, writeStored } from "@/lib/storage";
import { cn, relativeTime } from "@/lib/utils";
import { madeBy, useMyId } from "@/features/workbench/people";

type Sort = "edited" | "name";
type View = "grid" | "list";
const SORTS: Record<Sort, string> = { edited: "Last edited", name: "Name" };

export function ProjectsPage() {
    const { data: all } = useSuspenseQuery(projectListQuery);
    const { data: config } = useSuspenseQuery(configQuery);
    const now = useNow();
    const [query, setQuery] = useState("");
    const [sort, setSort] = useState<Sort>("edited");
    const [view, setView] = useState<View>(() => (readStored(STORAGE_KEYS.projectsView) === "list" ? "list" : "grid"));
    const [pendingDelete, setPendingDelete] = useState<ProjectListItem | null>(null);
    const [pendingLeave, setPendingLeave] = useState<ProjectListItem | null>(null);

    const q = query.trim().toLowerCase();
    const projects = all
        .filter((p) => !q || p.name.toLowerCase().includes(q))
        .toSorted((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)));
    const changeView = (v: View) => {
        setView(v);
        writeStored(STORAGE_KEYS.projectsView, v);
    };

    return (
        <div className="flex h-full">
            <DashboardNav>
                <InputGroup className="mb-2 h-8 bg-background shadow-none">
                    <InputGroupAddon>
                        <Search />
                    </InputGroupAddon>
                    <InputGroupInput placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
                </InputGroup>
            </DashboardNav>

            <main className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
                    <header className="flex flex-wrap items-center gap-3">
                        <h1 className="text-2xl font-bold tracking-[-0.02em]">Recents</h1>
                        <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">{all.length}</span>
                        {all.length > 0 && (
                            <div className="ml-auto flex items-center gap-2">
                                <Select value={sort} onValueChange={(v) => setSort(v as Sort)} items={SORTS}>
                                    <SelectTrigger size="sm" className="text-xs" aria-label="Sort">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {Object.entries(SORTS).map(([value, label]) => (
                                            <SelectItem key={value} value={value}>
                                                {label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <ToggleGroup variant="outline" size="sm" value={[view]} onValueChange={([v]) => v && changeView(v as View)} aria-label="Layout">
                                    <ToggleGroupItem value="grid" aria-label="Grid" className="px-2">
                                        <LayoutGrid />
                                    </ToggleGroupItem>
                                    <ToggleGroupItem value="list" aria-label="List" className="px-2">
                                        <List />
                                    </ToggleGroupItem>
                                </ToggleGroup>
                            </div>
                        )}
                    </header>

                    {all.length === 0 ? (
                        <AgentSetup mcpUrl={config.mcpUrl} />
                    ) : (
                        <>
                            <AgentSetupCard mcpUrl={config.mcpUrl} />
                            {projects.length === 0 && <p className="text-sm text-muted-foreground">No project matches “{query}”.</p>}
                            <ul
                                className={cn(view === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] pt-px pl-px" : "divide-y border bg-card")}
                            >
                                {projects.map((p) => (
                                    <ProjectItem
                                        key={p.id}
                                        project={p}
                                        view={view}
                                        now={now}
                                        onRemove={() => (p.role === "owner" ? setPendingDelete(p) : setPendingLeave(p))}
                                    />
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            </main>
            <DeleteProjectDialog project={pendingDelete} onClose={() => setPendingDelete(null)} />
            <LeaveProjectDialog project={pendingLeave} onClose={() => setPendingLeave(null)} />
        </div>
    );
}

/**
 * A project as a card (grid) or a row (list). Opening it is the only way the UI changes project. One shared with the
 * caller says who shared it, and its menu leaves it rather than deleting it.
 */
function ProjectItem({ project, view, now, onRemove }: { project: ProjectListItem; view: View; now: number; onRemove: () => void }) {
    const own = project.role === "owner";
    const theme = useSystemTheme();
    const thumb = useThumbnail(project.id, project.latestVersion, theme);
    const me = useMyId();
    const latest = project.latest;
    const image = (
        <div className={cn("overflow-hidden bg-viewport", view === "grid" ? "aspect-4/3 border-b" : "h-12 w-16 shrink-0 border")}>
            {thumb && <img src={thumb} alt="" className="size-full object-contain" />}
        </div>
    );
    const meta = (
        <p className="flex items-center gap-1 font-mono text-xs font-medium text-muted-foreground">
            {latest &&
                (latest.author === "agent" ? (
                    <Bot className="size-3 shrink-0" aria-label={madeBy("agent", latest.by, me)} />
                ) : (
                    <User className="size-3 shrink-0" aria-label={madeBy("user", latest.by, me)} />
                ))}
            <span className="shrink-0 tabular-nums">{latest ? `v${latest.seq}` : "No build yet"}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{relativeTime(project.updatedAt, now)}</span>
            {!own && (
                <>
                    <span aria-hidden>·</span>
                    <Users className="size-3 shrink-0" aria-hidden />
                    <span className="truncate" title={`Shared with you by ${project.sharedBy || "its owner"}`}>
                        {project.sharedBy || "Shared"}
                    </span>
                </>
            )}
        </p>
    );
    const menu = (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`More for ${project.name}`} className="text-muted-foreground" />}>
                <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                {own ? (
                    <DropdownMenuItem variant="destructive" onClick={onRemove}>
                        <Trash2 /> Delete project
                    </DropdownMenuItem>
                ) : (
                    <DropdownMenuItem onClick={onRemove}>
                        <LogOut /> Leave project
                    </DropdownMenuItem>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );

    if (view === "list") {
        return (
            <li className="group flex items-center gap-3 px-3 py-2 hover:bg-muted/50">
                <Link to="/p/$projectId" params={{ projectId: project.id }} className="flex min-w-0 flex-1 items-center gap-3 outline-none">
                    {image}
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold tracking-[-0.01em]">{project.name}</p>
                        {meta}
                    </div>
                    {latest && <StatusBadge latest={latest} />}
                </Link>
                {menu}
            </li>
        );
    }
    return (
        <li className="group cell-node -mt-px -ml-px flex flex-col border bg-card transition-colors hover:bg-background">
            <Link
                to="/p/$projectId"
                params={{ projectId: project.id }}
                className="flex flex-col outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
                {image}
                <div className="flex flex-col gap-2 p-3 pr-10">
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold tracking-[-0.01em]">{project.name}</p>
                        {meta}
                    </div>
                    {latest && <StatusBadge latest={latest} />}
                </div>
            </Link>
            <div className="absolute right-2 bottom-3">{menu}</div>
        </li>
    );
}

function StatusBadge({ latest }: { latest: LatestBuild }) {
    if (latest.problems) return <Badge variant="danger">{latest.problems === 1 ? "1 problem" : `${latest.problems} problems`}</Badge>;
    if (latest.supports) return <Badge variant="warning">Supports</Badge>;
    if (latest.warnings) return <Badge variant="warning">{latest.warnings === 1 ? "1 warning" : `${latest.warnings} warnings`}</Badge>;
    return <Badge variant="success">Ready</Badge>;
}

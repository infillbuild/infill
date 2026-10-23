// The first of the two levels: every project as a card, the way to the editor, and where the agent and printer are set up.
import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { LatestBuild, ProjectListItem } from "@infill/schemas";
import { Bot, Check, Clock, LayoutGrid, List, MoreHorizontal, Search, Trash2, User } from "lucide-react";
import { appStateQuery } from "@/api/app";
import { ConnectionDot } from "@/components/ConnectionDot";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PrinterPicker } from "@/features/profile/PrinterPicker";
import { AgentSetup, AgentSetupCard } from "@/features/projects/AgentSetup";
import { DeleteProjectDialog } from "@/features/projects/DeleteProjectDialog";
import { useThumbnail } from "@/features/projects/thumbnail";
import { useNow, useSystemTheme } from "@/lib/hooks";
import { readStored, STORAGE_KEYS, writeStored } from "@/lib/storage";
import { cn, relativeTime } from "@/lib/utils";

type Sort = "edited" | "name";
type View = "grid" | "list";
const SORTS: Record<Sort, string> = { edited: "Last edited", name: "Name" };

export function ProjectsPage() {
    const { data: app } = useSuspenseQuery(appStateQuery);
    const now = useNow();
    const [query, setQuery] = useState("");
    const [sort, setSort] = useState<Sort>("edited");
    const [view, setView] = useState<View>(() => (readStored(STORAGE_KEYS.projectsView) === "list" ? "list" : "grid"));
    const [pendingDelete, setPendingDelete] = useState<ProjectListItem | null>(null);

    const q = query.trim().toLowerCase();
    const projects = app.projects
        .filter((p) => !q || p.name.toLowerCase().includes(q))
        .toSorted((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)));
    const changeView = (v: View) => {
        setView(v);
        writeStored(STORAGE_KEYS.projectsView, v);
    };

    return (
        <div className="flex h-full">
            <nav className="flex h-full w-60 shrink-0 flex-col gap-1 border-r bg-sidebar p-3" aria-label="Projects">
                <div className="mb-2 flex h-9 items-center gap-2 px-1.5">
                    <img src="/logo.svg" alt="" className="size-5" />
                    <span className="text-sm font-semibold tracking-tight">Infill</span>
                    <ConnectionDot className="ml-auto" />
                </div>
                <InputGroup className="mb-2 h-8 bg-background shadow-none">
                    <InputGroupAddon>
                        <Search />
                    </InputGroupAddon>
                    <InputGroupInput placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} />
                </InputGroup>
                <Link to="/projects" className="flex h-8 items-center gap-2 rounded-md bg-muted px-2 text-sm font-medium" aria-current="page">
                    <Clock className="size-4 text-muted-foreground" /> Recents
                </Link>
                <div className="mt-auto">
                    <PrinterPicker variant="card" />
                </div>
            </nav>

            <main className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
                    <header className="flex flex-wrap items-center gap-3">
                        <h1 className="text-xl font-semibold tracking-tight">Recents</h1>
                        <span className="text-sm text-muted-foreground tabular-nums">{app.projects.length}</span>
                        {app.projects.length > 0 && (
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

                    {app.projects.length === 0 ? (
                        <AgentSetup mcpUrl={app.mcpUrl} />
                    ) : (
                        <>
                            <AgentSetupCard mcpUrl={app.mcpUrl} />
                            {projects.length === 0 && <p className="text-sm text-muted-foreground">No project matches “{query}”.</p>}
                            <ul
                                className={cn(
                                    view === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-5 gap-y-6" : "divide-y rounded-xl border",
                                )}
                            >
                                {projects.map((p) => (
                                    <ProjectItem
                                        key={p.id}
                                        project={p}
                                        view={view}
                                        agentHere={p.id === app.agentProjectId}
                                        now={now}
                                        onDelete={() => setPendingDelete(p)}
                                    />
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            </main>
            <DeleteProjectDialog project={pendingDelete} onClose={() => setPendingDelete(null)} />
        </div>
    );
}

/** A project as a card (grid) or a row (list). Opening it is the only way the UI changes project. */
function ProjectItem({
    project,
    view,
    agentHere,
    now,
    onDelete,
}: {
    project: ProjectListItem;
    view: View;
    agentHere: boolean;
    now: number;
    onDelete: () => void;
}) {
    const theme = useSystemTheme();
    const thumb = useThumbnail(project.id, project.latestVersion, theme);
    const latest = project.latest;
    const image = (
        <div className={cn("relative overflow-hidden border bg-viewport", view === "grid" ? "aspect-4/3 rounded-xl" : "h-12 w-16 shrink-0 rounded-md")}>
            {thumb && <img src={thumb} alt="" className="size-full object-contain" />}
            {agentHere && view === "grid" && (
                <Badge variant="brand" className="absolute top-2 left-2 bg-card/90 backdrop-blur">
                    <Bot /> Agent
                </Badge>
            )}
        </div>
    );
    const meta = (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {latest && (latest.author === "agent" ? <Bot className="size-3" aria-label="Agent" /> : <User className="size-3" aria-label="You" />)}
            <span className="tabular-nums">{latest ? `v${latest.seq}` : "No build yet"}</span>
            <span aria-hidden>·</span>
            <span>{relativeTime(project.updatedAt, now)}</span>
        </p>
    );
    const menu = (
        <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`More for ${project.name}`} className="text-muted-foreground" />}>
                <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" onClick={onDelete}>
                    <Trash2 /> Delete project
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );

    if (view === "list") {
        return (
            <li className="group flex items-center gap-3 px-3 py-2 hover:bg-muted/50">
                <Link to="/p/$projectId" params={{ projectId: project.id }} className="flex min-w-0 flex-1 items-center gap-3 outline-none">
                    {image}
                    <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                            {project.name}
                            {agentHere && <Bot className="size-3.5 shrink-0 text-brand" aria-label="The agent is working on this project" />}
                        </p>
                        {meta}
                    </div>
                    {latest && <StatusBadge latest={latest} />}
                </Link>
                {menu}
            </li>
        );
    }
    return (
        <li className="group relative flex flex-col gap-2.5">
            <Link
                to="/p/$projectId"
                params={{ projectId: project.id }}
                className="flex flex-col gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring [&>div:first-child]:transition-colors hover:[&>div:first-child]:border-foreground/20"
            >
                {image}
                <div className="flex items-start gap-2 px-0.5 pr-7">
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{project.name}</p>
                        {meta}
                    </div>
                    {latest && <StatusBadge latest={latest} />}
                </div>
            </Link>
            <div className="absolute right-0 bottom-3">{menu}</div>
        </li>
    );
}

function StatusBadge({ latest }: { latest: LatestBuild }) {
    if (latest.problems) return <Badge variant="danger">{latest.problems === 1 ? "1 problem" : `${latest.problems} problems`}</Badge>;
    if (latest.supports) return <Badge variant="warning">Supports</Badge>;
    if (latest.warnings) return <Badge variant="warning">{latest.warnings === 1 ? "1 warning" : `${latest.warnings} warnings`}</Badge>;
    return (
        <Badge variant="success">
            <Check /> Ready
        </Badge>
    );
}

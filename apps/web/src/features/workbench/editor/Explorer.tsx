import { useState } from "react";
import { ChevronRight, FileCode2, FilePlus, Folder, FolderOpen, Search, TextSearch, FilePenLine, Trash2 } from "lucide-react";
import { Button } from "@infill/ui/components/button";
import { cn } from "@/lib/utils";
import type { RequirementReport } from "@infill/schemas";

export function Explorer({
    paths,
    path,
    dirty,
    changed,
    report,
    locked,
    open,
    create,
    remove,
    rename,
    search,
    setSearch,
    read,
}: {
    paths: string[];
    path: string;
    dirty: string[];
    changed: string[];
    report: RequirementReport;
    locked: boolean;
    open: (p: string, line?: number) => void;
    create: () => void;
    remove: () => void;
    rename: () => void;
    search: "files" | "text" | null;
    setSearch: (mode: "files" | "text" | null) => void;
    read: (p: string) => string;
}) {
    const [query, setQuery] = useState("");
    const [closed, setClosed] = useState<string[]>([]);
    const sorted = paths.toSorted((a, b) => Number(b === "model.py") - Number(a === "model.py") || a.localeCompare(b));
    const hits: { file: string; line?: number; label: string }[] = [];
    const term = query.toLowerCase();
    if (search)
        for (const file of sorted) {
            if (search === "files" || !term) {
                if (file.toLowerCase().includes(term)) hits.push({ file, label: file });
            } else
                for (const [i, line] of read(file).split("\n").entries()) {
                    if (line.toLowerCase().includes(term)) hits.push({ file, line: i + 1, label: line.trim() });
                    if (hits.length >= 100) break;
                }
            if (hits.length >= 100) break;
        }
    function tree(prefix: string, indent: number): React.ReactNode {
        const names = [...new Set(sorted.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length).split("/")[0]!))];
        return names.map((name) => {
            const p = prefix + name;
            const style = { paddingLeft: 10 + indent * 14 };
            if (!paths.includes(p)) {
                const folded = closed.includes(p);
                const Icon = folded ? Folder : FolderOpen;
                return (
                    <div key={p}>
                        <button
                            style={style}
                            className="flex h-7 w-full items-center gap-1 text-muted-foreground hover:bg-muted"
                            aria-expanded={!folded}
                            onClick={() => setClosed(folded ? closed.filter((f) => f !== p) : [...closed, p])}
                        >
                            <ChevronRight className={cn("size-3", !folded && "rotate-90")} />
                            <Icon className="size-3.5" />
                            {name}
                        </button>
                        {!folded && tree(p + "/", indent + 1)}
                    </div>
                );
            }
            const checks = report.items.filter((i) => i.source?.file === p);
            const passed = checks.filter((i) => i.result.status === "pass").length;
            return (
                <button
                    key={p}
                    title={p}
                    style={style}
                    className={cn("flex h-7 w-full items-center gap-2 pr-2 hover:bg-muted", path === p && "bg-brand/10 text-brand")}
                    onClick={() => open(p)}
                >
                    <FileCode2 className="ml-1 size-3.5 shrink-0" />
                    <span className="flex-1 truncate text-left">{name}</span>
                    {checks.length > 0 && (
                        <span className={passed === checks.length ? "text-success" : "text-warning"}>
                            {passed}/{checks.length}
                        </span>
                    )}
                    {dirty.includes(p) ? (
                        <span title="Unsaved" className="size-1.5 rounded-full bg-brand" />
                    ) : changed.includes(p) ? (
                        <span title="Changed since build" className="text-warning">
                            M
                        </span>
                    ) : null}
                </button>
            );
        });
    }
    const actions = [
        { label: "Find in project", Icon: TextSearch, run: () => setSearch("text"), disabled: false },
        { label: "New file", Icon: FilePlus, run: create, disabled: locked },
        { label: "Rename or move file", Icon: FilePenLine, run: rename, disabled: locked || path === "model.py" || dirty.includes(path) },
        { label: "Delete file", Icon: Trash2, run: remove, disabled: locked || path === "model.py" || dirty.includes(path) },
    ];
    return (
        <aside className="flex w-52 shrink-0 flex-col border-r bg-muted/20 text-xs">
            <div className="flex h-10 shrink-0 items-center gap-0.5 border-b pr-2 pl-3">
                <span className="mr-auto font-medium">Files</span>
                {actions.map(({ label, Icon, run, disabled }) => (
                    <Button key={label} aria-label={label} title={label} variant="ghost" size="icon-xs" disabled={disabled} onClick={run}>
                        <Icon />
                    </Button>
                ))}
            </div>
            {search && (
                <div className="flex items-center gap-2 border-b px-2">
                    <Search className="size-3.5" />
                    <input
                        key={search}
                        ref={focus}
                        className="h-8 w-full min-w-0 outline-none"
                        value={query}
                        placeholder={search === "text" ? "Find in project" : "Open file…"}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Escape") setSearch(null);
                            if (e.key === "Enter" && hits[0]) open(hits[0].file, hits[0].line);
                        }}
                    />
                    <Button size="xs" variant="ghost" onClick={() => setSearch(null)}>
                        Esc
                    </Button>
                </div>
            )}
            <div className="min-h-0 flex-1 overflow-auto py-1.5">
                {search ? (
                    hits.length ? (
                        hits.map((h) => (
                            <button
                                key={h.file + ":" + h.line}
                                className="block w-full truncate px-3 py-1.5 text-left hover:bg-muted"
                                onClick={() => open(h.file, h.line)}
                            >
                                {h.line && (
                                    <div className="truncate text-muted-foreground">
                                        {h.file} · {h.line}
                                    </div>
                                )}
                                {h.label}
                            </button>
                        ))
                    ) : (
                        <p className="p-3 text-muted-foreground">No matches</p>
                    )
                ) : (
                    tree("", 0)
                )}
            </div>
        </aside>
    );
}
function focus(node: HTMLInputElement | null) {
    node?.focus();
    node?.select();
}

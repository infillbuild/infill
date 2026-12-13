import { useBlocker } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { BuildError, ProjectDetail } from "@infill/schemas";
import type { Theme } from "@infill/scene";
import { AlertCircle, Check, GitCompareArrows, PanelLeft, ListChecks, Play, Save, TriangleAlert, X } from "lucide-react";
import { ApiError, errorMessage } from "@/api/client";
import { projectQuery } from "@/api/projects";
import { request } from "@/api/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Explorer } from "./Explorer";
import { Comparison } from "./Comparison";
import { completions } from "./assistance";
import { useWorkbench } from "../store";
import type { BuildReply } from "@infill/schemas";
import "./workspace.css";

import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Spinner } from "@infill/ui/components/spinner";

import type { monaco as Monaco } from "@/features/workbench/editor/monaco";
import { LockBanner } from "@/features/workbench/LockBanner";
import { MOD_KEY } from "@/lib/platform";
import { cn } from "@/lib/utils";

function focusFileName(input: HTMLInputElement | null) {
    input?.focus();
}

type MonacoApi = typeof Monaco;
type Status = { kind: "saving" } | { kind: "saved"; text: string } | { kind: "error"; text: string } | null;

/**
 * The project's files in Monaco. Save working files independently of the build. While the agent is mid-change
 * the editor is read-only (and shows the agent's edits live) until the user takes over. Each file remembers the
 * server text it was loaded from, so an edit that would overwrite someone else's change is caught.
 */
export function CodeEditor({
    project,
    theme,
    buildError,
    now,
    visible,
}: {
    visible: boolean;
    project: ProjectDetail;
    theme: Theme;
    buildError: BuildError | null;
    now: number;
}) {
    const host = useRef<HTMLDivElement>(null);
    const [m, setMonaco] = useState<MonacoApi | null>(null);
    const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
    const models = useRef(new Map<string, Monaco.editor.ITextModel>());
    /** Server text each model was last in sync with. */
    const base = useRef(new Map<string, string>());
    const [selected, setSelected] = useState("model.py");
    const [dirty, setDirty] = useState<string[]>([]);
    const [conflicts, setConflicts] = useState<Record<string, string>>({});
    const [status, setStatus] = useState<Status>(null);
    const locked = Boolean(project.editLock);
    const [newFile, setNewFile] = useState<string | null>(null);
    const paths = [...Object.keys(project.files), ...dirty.filter((p) => !Object.hasOwn(project.files, p))];
    const path = paths.includes(selected) ? selected : (paths[0] ?? "model.py");

    const [busy, setBusy] = useState(false);
    const [rename, setRename] = useState(false);
    const [explorer, setExplorer] = useState(true);
    const [search, setSearch] = useState<"files" | "text" | null>(null);
    const [diff, setDiff] = useState(false);
    const [output, setOutput] = useState(false);
    const [tabs, setTabs] = useState(["model.py"]);
    const jump = useWorkbench((s) => s.jump);
    const goTo = useWorkbench((s) => s.goTo);
    const setCodeOpen = useWorkbench((s) => s.setCodeOpen);
    const cache = useQueryClient();
    const url = "/api/projects/" + project.id;
    const baseline = useQuery({
        queryKey: ["source", url, project.latestVersion],
        enabled: visible && !!project.latestVersion,
        staleTime: Infinity,
        queryFn: () => request<Record<string, string>>("GET", url + "/versions/" + project.latestVersion + "/files"),
    });
    const changed = baseline.data
        ? [...new Set([...Object.keys(project.files), ...Object.keys(baseline.data)])].filter((p) => baseline.data[p] !== project.files[p])
        : [];
    const stale = changed.length > 0 || dirty.length > 0;
    const viewStates = useRef(new Map<string, Monaco.editor.ICodeEditorViewState>());
    const open = (file: string, line?: number) => {
        setSearch(null);
        setDiff(false);
        setSelected(file);
        setTabs((t) => (t.includes(file) ? t : [...t, file]));
        if (line)
            requestAnimationFrame(() => {
                if (editor.current?.getModel() !== models.current.get(file)) return;
                editor.current?.revealLineInCenter(line);
                editor.current?.setPosition({ lineNumber: line, column: 1 });
                editor.current?.focus();
            });
    };
    const navigate = useEffectEvent(open);
    useEffect(() => {
        if (jump && m) {
            const frame = requestAnimationFrame(() => navigate(jump.file, jump.line));
            return () => cancelAnimationFrame(frame);
        }
    }, [jump, m]);
    useEffect(() => {
        if (!m) return;
        const provider = completions(m, project);
        return () => provider.dispose();
    }, [m, project]);
    const key = useEffectEvent((e: KeyboardEvent) => {
        if (!visible || !(e.ctrlKey || e.metaKey)) return;
        const k = e.key.toLowerCase();
        if (k === "p" || (k === "f" && e.shiftKey)) {
            setExplorer(true);
            setSearch(k === "p" ? "files" : "text");
        } else if (k === "e") {
            setCodeOpen(false);
        } else if (k === "enter" || k === "s") {
            void save(k === "enter");
        } else return;
        e.preventDefault();
        e.stopPropagation();
    });
    useEffect(() => {
        const handler = (e: KeyboardEvent) => key(e);
        window.addEventListener("keydown", handler, true);
        return () => window.removeEventListener("keydown", handler, true);
    }, []);
    const [activeModel, setActiveModel] = useState<Monaco.editor.ITextModel | null>(null);
    const findings = project.requirements.items;
    const issues = stale ? [] : findings.filter((i) => ["fail", "error", "inconclusive"].includes(i.result.status));
    const issueCount = Number(!!buildError) + issues.length + (project.versions[0]?.warnings.length ?? 0) + (project.versions[0]?.problems.length ?? 0);
    async function move(to?: string) {
        if (locked || busy || path === "model.py" || dirty.includes(path)) return;
        if (!to && !window.confirm("Delete " + path + " from the working files? Saved versions keep their copies.")) return;
        const content = project.files[path];
        if (content == null) return;
        setBusy(true);
        try {
            await request("PATCH", url + "/files", {
                revision: project.revision,
                files: [{ path, base: content, content: null }, ...(to ? [{ path: to, content, base: null }] : [])],
            });
            await cache.invalidateQueries(projectQuery(project.id));
            setTabs((t) => t.filter((f) => f !== path));
            open(to ?? "model.py");
            setNewFile(null);
            setRename(false);
            setStatus({ kind: "saved", text: to ? "Moved · review imports" : "Deleted · build to update" });
        } catch (error) {
            setStatus({ kind: "error", text: errorMessage(error) });
        } finally {
            setBusy(false);
        }
    }
    const recomputeDirty = () => setDirty([...models.current].filter(([p, model]) => model.getValue() !== base.current.get(p)).map(([p]) => p));

    useEffect(() => {
        let cancelled = false;
        void import("@/features/workbench/editor/monaco").then(({ monaco }) => !cancelled && setMonaco(monaco));
        return () => {
            cancelled = true;
        };
    }, []);

    // Create the editor once Monaco is loaded. (Its theme is set by the effect after this one.)
    useEffect(() => {
        if (!m || !host.current) return;
        const ed = m.editor.create(host.current, {
            automaticLayout: true,
            glyphMargin: true,
            fontSize: 13,
            lineHeight: 19,
            fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            tabSize: 4,
            insertSpaces: true,
            renderLineHighlight: "line",
            padding: { top: 8 },
        });
        ed.onDidChangeModel(() => setActiveModel(ed.getModel()));
        editor.current = ed;
        const modelMap = models.current;
        const baseMap = base.current;
        return () => {
            ed.dispose();
            editor.current = null;
            for (const model of modelMap.values()) model.dispose();
            modelMap.clear();
            baseMap.clear();
        };
    }, [m]);

    useEffect(() => {
        m?.editor.setTheme(theme === "dark" ? "infill-dark" : "infill-light");
    }, [m, theme]);

    function addFile() {
        if (!m || locked || !newFile) return;
        const p = newFile.trim();
        if (!/^(?:[a-zA-Z_]\w*\/)*[a-zA-Z_]\w*\.(py|txt|md|json)$/.test(p)) {
            setStatus({ kind: "error", text: "Use a path such as components/base.py, notes.md, notes.txt or data.json." });
            return;
        }
        if (models.current.has(p) || paths.includes(p)) {
            setStatus({ kind: "error", text: "That file already exists." });
            return;
        }
        if (rename) {
            void move(p);
            return;
        }
        // No base until the first successful save. A concurrent create is a conflict.
        const model = m.editor.createModel("", p.endsWith(".py") ? "python" : "plaintext", m.Uri.parse(`file:///${project.id}/${p}`));
        model.onDidChangeContent(recomputeDirty);
        models.current.set(p, model);
        recomputeDirty();
        open(p);
        setStatus(null);
        setNewFile(null);
        editor.current?.focus();
    }

    // Bring models in line with the server's files: live updates where the user has no unsaved edits, conflicts where they do.
    useEffect(() => {
        if (!m) return;
        const found: Record<string, string> = {};
        // Restoring a version can remove files. Retain unsaved buffers.
        for (const [p, model] of models.current) {
            if (!Object.hasOwn(project.files, p) && model.getValue() === base.current.get(p)) {
                models.current.delete(p);
                base.current.delete(p);
                model.dispose();
            }
        }
        for (const [p, text] of Object.entries(project.files)) {
            let model = models.current.get(p);
            if (!model) {
                model = m.editor.createModel(text, p.endsWith(".py") ? "python" : "plaintext", m.Uri.parse(`file:///${project.id}/${p}`));
                model.onDidChangeContent(recomputeDirty);
                models.current.set(p, model);
                base.current.set(p, text);
                continue;
            }
            const was = base.current.get(p);
            if (text === was) continue;
            if (model.getValue() === was) {
                base.current.set(p, text);
                replaceMinimal(m, model, text);
            } else if (model.getValue() === text) {
                base.current.set(p, text); // the server caught up with this buffer (our own save)
            } else {
                found[p] = text;
            }
        }
        // Monaco's models are the source of truth for the buffers; React state only mirrors what they found.
        // oxlint-disable-next-line react/set-state-in-effect
        setConflicts((c) => ({ ...c, ...found }));
        recomputeDirty();
    }, [m, project.id, project.files]);

    useEffect(() => {
        const model = models.current.get(path);
        if (m && editor.current && model && editor.current.getModel() !== model) {
            const old = editor.current.getModel();
            const state = editor.current.saveViewState();
            if (old && state) viewStates.current.set(old.uri.toString(), state);
            editor.current.setModel(model);
            editor.current.restoreViewState(viewStates.current.get(model.uri.toString()) ?? null);
        }
    }, [m, path, project.files]);

    useEffect(() => {
        editor.current?.updateOptions({ readOnly: locked, readOnlyMessage: { value: "The agent is mid-change. Take over to edit." } });
    }, [locked, m]);

    useEffect(() => {
        if (!m || !editor.current) return;
        const model = models.current.get(path);
        if (!model || editor.current.getModel() !== model) return;
        const decorations = editor.current.createDecorationsCollection(
            findings.flatMap((i) => {
                const src = i.source;
                if (!src || src.file !== path || src.line > model.getLineCount()) return [];
                const verdict = stale ? "stale" : i.result.status;
                const label = verdict + (i.result.actual != null && !stale ? " · " + i.result.actual : "");
                return [
                    {
                        range: new m.Range(src.line, 1, src.line, model.getLineMaxColumn(src.line)),
                        options: {
                            isWholeLine: true,
                            glyphMarginClassName: "infill-check " + verdict,
                            glyphMarginHoverMessage: { value: i.title + " · " + label },
                            after: { content: "    " + label, inlineClassName: "infill-verdict " + verdict },
                        },
                    },
                ];
            }),
        );
        return () => decorations.clear();
    }, [m, findings, path, stale, project.files]);
    // Show the last failed build's error on its line.
    useEffect(() => {
        if (!m) return;
        for (const [p, model] of models.current) {
            const line = buildError?.line;
            const here = buildError && line && (buildError.file ?? "model.py") === p && line <= model.getLineCount();
            m.editor.setModelMarkers(
                model,
                "build",
                here
                    ? [
                          {
                              severity: m.MarkerSeverity.Error,
                              message: `${buildError.type}: ${buildError.message}`,
                              startLineNumber: line,
                              endLineNumber: line,
                              startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
                              endColumn: model.getLineMaxColumn(line),
                          },
                      ]
                    : [],
            );
        }
    }, [m, buildError, project.files]);

    // URL-only history changes keep this component mounted. Other routes dispose the models.
    useBlocker({
        disabled: dirty.length === 0,
        enableBeforeUnload: dirty.length > 0,
        shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && !window.confirm("Leave this project and discard unsaved edits?"),
    });

    async function save(build: boolean) {
        if (locked || busy || (!build && !dirty.length) || Object.keys(conflicts).length) return;
        const pending = dirty.filter((p) => models.current.has(p));
        const files = pending.map((p) => ({ path: p, content: models.current.get(p)!.getValue(), base: base.current.get(p) ?? null }));
        setBusy(true);
        setStatus({ kind: "saving" });
        try {
            let revision = project.revision;
            if (files.length) {
                revision = (await request<{ revision: number }>("PATCH", url + "/files", { files, revision })).revision;
                for (const f of files) base.current.set(f.path, f.content);
                setConflicts({});
                recomputeDirty();
                await cache.invalidateQueries(projectQuery(project.id));
            }
            if (!build) {
                setStatus({ kind: "saved", text: "Saved" });
                return;
            }
            const r = await request<BuildReply>("POST", url + "/build", { revision });
            await cache.invalidateQueries(projectQuery(project.id));
            if (r.ok) setStatus({ kind: "saved", text: r.unchanged ? "Saved · no change to the model" : `Saved as v${r.version}` });
            else {
                const e = r.error;
                setStatus({ kind: "error", text: `Saved, but the build failed${e ? `: ${e.type}${e.line ? ` on line ${e.line}` : ""}` : ""}` });
            }
        } catch (err) {
            const conflict = err instanceof ApiError ? err.problem.conflict : undefined;
            if (conflict) {
                setConflicts((c) => ({ ...c, [conflict.path]: conflict.current }));
                setStatus(null);
            } else setStatus({ kind: "error", text: errorMessage(err) });
        } finally {
            setBusy(false);
        }
    }

    function resolveConflict(p: string, keep: "theirs" | "mine") {
        const server = conflicts[p];
        const model = models.current.get(p);
        if (server === undefined || !model) return;
        base.current.set(p, server);
        if (keep === "theirs") model.setValue(server);
        setConflicts((c) => Object.fromEntries(Object.entries(c).filter(([q]) => q !== p)));
        recomputeDirty();
    }

    function discard() {
        for (const p of dirty) {
            const model = models.current.get(p);
            const text = project.files[p];
            if (model && text !== undefined) {
                base.current.set(p, text);
                model.setValue(text);
            } else if (model) {
                models.current.delete(p);
                base.current.delete(p);
                model.dispose();
                if (selected === p) setSelected("model.py");
            }
        }
        setConflicts({});
        recomputeDirty();
        setStatus(null);
    }

    const conflictPaths = Object.keys(conflicts);
    const openTabs = [...new Set([...tabs.filter((p) => paths.includes(p)), path])];
    const explorerProps = {
        paths,
        path,
        dirty,
        changed,
        locked: locked || busy || !m,
        open,
        create: () => {
            setRename(false);
            setNewFile("");
        },
        remove: () => void move(),
        rename: () => {
            setRename(true);
            setNewFile(path);
        },
        search,
        setSearch,
        read: (p: string) => models.current.get(p)?.getValue() ?? project.files[p] ?? "",
    };
    return (
        <div className="flex h-full min-w-0 flex-col text-xs">
            <div className="flex min-h-0 flex-1">
                {explorer && <Explorer {...explorerProps} />}
                <div className="relative flex min-w-0 flex-1 flex-col">
                    <div className="flex h-10 shrink-0 items-center gap-1 border-b pr-16 pl-2">
                        <Button variant="ghost" size="icon-xs" title="Files" aria-label="Files" aria-pressed={explorer} onClick={() => setExplorer(!explorer)}>
                            <PanelLeft />
                        </Button>
                        <div role="tablist" aria-label="Open files" className="flex h-full min-w-0 flex-1 overflow-auto">
                            {openTabs.map((p) => (
                                <div
                                    key={p}
                                    className={cn(
                                        "flex shrink-0 items-center gap-1 border-r border-b-2 border-b-transparent px-2",
                                        path === p ? "border-b-brand bg-background" : "text-muted-foreground",
                                    )}
                                >
                                    <button
                                        role="tab"
                                        aria-selected={path === p}
                                        className="flex h-full items-center gap-1.5 font-mono"
                                        onClick={() => open(p)}
                                    >
                                        {p}
                                        {dirty.includes(p) && <span className="size-1.5 rounded-full bg-brand" />}
                                    </button>
                                    {openTabs.length > 1 && (
                                        <button
                                            aria-label={"Close " + p}
                                            onClick={() => {
                                                setTabs(openTabs.filter((f) => f !== p));
                                                if (path === p) open(openTabs.find((f) => f !== p)!);
                                            }}
                                        >
                                            <X className="size-3" />
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                        {(diff || changed.includes(path) || dirty.includes(path)) && (
                            <Button
                                title="Compare with last build"
                                aria-label="Compare with last build"
                                variant={diff ? "secondary" : "ghost"}
                                size="xs"
                                aria-pressed={diff}
                                disabled={!baseline.data || !m}
                                onClick={() => setDiff(!diff)}
                            >
                                <GitCompareArrows /> Compare
                            </Button>
                        )}
                    </div>
                    {newFile !== null && !locked && (
                        <form
                            className="flex items-center gap-2 border-b p-2"
                            onSubmit={(e) => {
                                e.preventDefault();
                                addFile();
                            }}
                        >
                            <input
                                ref={focusFileName}
                                aria-label="File path"
                                placeholder="components/base.py"
                                className="h-8 min-w-0 flex-1 border bg-background px-2 font-mono text-xs"
                                value={newFile}
                                onChange={(e) => setNewFile(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Escape") setNewFile(null);
                                }}
                            />
                            <Button type="submit" size="sm" disabled={!newFile.trim()}>
                                {rename ? "Move file" : "Create file"}
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setNewFile(null)}>
                                Cancel
                            </Button>
                        </form>
                    )}
                    {project.editLock && <LockBanner projectId={project.id} lock={project.editLock} now={now} className="mx-3 mt-2" />}
                    {conflictPaths.map((p) => (
                        <Alert key={p} variant="warning" className="mx-3 mt-2 w-auto px-3 py-2 text-xs">
                            <TriangleAlert />
                            <AlertTitle>{p} changed while you were editing it.</AlertTitle>
                            <AlertDescription className="text-xs">
                                <p>Usually the agent. Keep your version (it overwrites theirs when you save) or load theirs (your unsaved edits are lost).</p>
                                <div className="mt-1.5 flex gap-2">
                                    <Button size="sm" variant="outline" onClick={() => resolveConflict(p, "mine")}>
                                        Keep mine
                                    </Button>
                                    <Button size="sm" variant="ghost" onClick={() => resolveConflict(p, "theirs")}>
                                        Load theirs
                                    </Button>
                                </div>
                            </AlertDescription>
                        </Alert>
                    ))}
                    <div className="relative min-h-0 flex-1 pt-1">
                        <div ref={host} className={diff ? "hidden" : "absolute inset-0"} data-testid="code-editor" />
                        {diff && m && activeModel && <Comparison m={m} original={baseline.data?.[path] ?? ""} modified={activeModel} />}
                        {!m && (
                            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                                <Spinner className="mr-1.5 size-3.5" /> Loading editor…
                            </div>
                        )}
                    </div>
                    {issueCount > 0 && output && (
                        <div className="max-h-32 shrink-0 overflow-auto border-t bg-muted/20 px-3 py-1.5">
                            {buildError && (
                                <button className="block text-left text-destructive" onClick={() => open(buildError.file ?? "model.py", buildError.line ?? 1)}>
                                    {buildError.file} {buildError.line} · {buildError.message}
                                </button>
                            )}
                            {issues.map((i) => (
                                <button
                                    key={i.id}
                                    className="block w-full truncate py-0.5 text-left hover:text-brand"
                                    onClick={() => i.source && goTo(i.source.file, i.source.line)}
                                >
                                    {i.source && (
                                        <span className="mr-2 font-mono text-muted-foreground">
                                            {i.source.file}:{i.source.line}
                                        </span>
                                    )}
                                    {i.title} · {i.result.status} {i.result.detail}
                                </button>
                            ))}
                            {project.versions[0]?.problems.map((p) => (
                                <div key={p} className="text-destructive">
                                    {p}
                                </div>
                            ))}
                            {project.versions[0]?.warnings.map((p) => (
                                <div key={p} className="text-warning">
                                    {p}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
            <div className="flex h-10 shrink-0 items-center gap-2 overflow-x-auto border-t px-2 whitespace-nowrap">
                {issueCount > 0 && (
                    <Button size="xs" variant="ghost" aria-expanded={output} onClick={() => setOutput(!output)}>
                        <ListChecks />
                        Issues {issueCount}
                    </Button>
                )}
                <span className="ml-auto text-muted-foreground">
                    {diff ? "Comparing · " : ""}
                    {project.latestVersion ? "v" + project.latestVersion : "No build"}
                    {dirty.length ? " · " + dirty.length + " unsaved" : changed.length ? " · Unbuilt" : ""}
                </span>
                <StatusText status={status} />
                {dirty.length > 0 && !locked && (
                    <Button size="xs" variant="ghost" disabled={busy} onClick={discard}>
                        Discard
                    </Button>
                )}
                <Button
                    variant="outline"
                    size="xs"
                    title={MOD_KEY + "S"}
                    onClick={() => void save(false)}
                    disabled={!dirty.length || locked || busy || conflictPaths.length > 0}
                >
                    <Save />
                    Save
                </Button>
                <Button size="xs" title={MOD_KEY + "Enter"} onClick={() => void save(true)} disabled={locked || busy || conflictPaths.length > 0}>
                    {busy ? <Spinner /> : <Play />}Build
                </Button>
            </div>
        </div>
    );
}

function StatusText({ status }: { status: Status }) {
    if (!status || status.kind === "saving") return null;
    return (
        <span
            className={cn("flex max-w-56 items-center gap-1 truncate text-xs", status.kind === "error" ? "text-destructive" : "text-muted-foreground")}
            title={status.text}
        >
            {status.kind === "error" ? <AlertCircle className="size-3.5 shrink-0" /> : <Check className="size-3.5 shrink-0 text-success" />}
            {status.text}
        </span>
    );
}

/** Replace a model's text by editing only the changed middle, so the cursor and scroll position stay put. */
function replaceMinimal(m: MonacoApi, model: Monaco.editor.ITextModel, text: string): void {
    const old = model.getValue();
    let pre = 0;
    while (pre < old.length && pre < text.length && old[pre] === text[pre]) pre++;
    let suf = 0;
    while (suf < old.length - pre && suf < text.length - pre && old[old.length - 1 - suf] === text[text.length - 1 - suf]) suf++;
    const start = model.getPositionAt(pre);
    const end = model.getPositionAt(old.length - suf);
    model.pushEditOperations(
        [],
        [{ range: new m.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: text.slice(pre, text.length - suf) }],
        () => null,
    );
}

import { useBlocker } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { BuildError, ProjectDetail } from "@infill/schemas";
import type { Theme } from "@infill/scene";
import { AlertCircle, Check, FilePlus, Save, TriangleAlert, X } from "lucide-react";
import { ApiError, errorMessage } from "@/api/client";
import { useSaveFiles } from "@/api/projects";
import { WithTooltip } from "@/components/WithTooltip";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Spinner } from "@infill/ui/components/spinner";
import { Tabs, TabsList, TabsTrigger } from "@infill/ui/components/tabs";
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
 * The project's files in Monaco. Saving builds a version authored by the user. While the agent is mid-change
 * the editor is read-only (and shows the agent's edits live) until the user takes over. Each file remembers the
 * server text it was loaded from, so an edit that would overwrite someone else's change is caught.
 */
export function CodeEditor({
    project,
    theme,
    buildError,
    now,
    onClose,
}: {
    project: ProjectDetail;
    theme: Theme;
    buildError: BuildError | null;
    now: number;
    /** Closes the code panel (the editor stays mounted, so unsaved edits survive). */
    onClose?: () => void;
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
    const saveFiles = useSaveFiles(project.id);
    const locked = Boolean(project.editLock);
    const [newFile, setNewFile] = useState<string | null>(null);
    const paths = [...Object.keys(project.files), ...dirty.filter((p) => !Object.hasOwn(project.files, p))];
    const path = paths.includes(selected) ? selected : (paths[0] ?? "model.py");

    const recomputeDirty = () => setDirty([...models.current].filter(([p, model]) => model.getValue() !== base.current.get(p)).map(([p]) => p));

    useEffect(() => {
        let cancelled = false;
        void import("@/features/workbench/editor/monaco").then(({ monaco }) => !cancelled && setMonaco(monaco));
        return () => {
            cancelled = true;
        };
    }, []);

    const onSaveShortcut = useEffectEvent(() => void save());

    // Create the editor once Monaco is loaded. (Its theme is set by the effect after this one.)
    useEffect(() => {
        if (!m || !host.current) return;
        const ed = m.editor.create(host.current, {
            automaticLayout: true,
            fontSize: 12,
            lineHeight: 19,
            fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            tabSize: 4,
            insertSpaces: true,
            renderLineHighlight: "line",
            padding: { top: 8 },
        });
        ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => onSaveShortcut());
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
        // No base until the first successful save. A concurrent create is a conflict.
        const model = m.editor.createModel("", p.endsWith(".py") ? "python" : "plaintext", m.Uri.parse(`file:///${project.id}/${p}`));
        model.onDidChangeContent(recomputeDirty);
        models.current.set(p, model);
        recomputeDirty();
        setSelected(p);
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
        if (m && editor.current && model && editor.current.getModel() !== model) editor.current.setModel(model);
    }, [m, path, project.files]);

    useEffect(() => {
        editor.current?.updateOptions({ readOnly: locked, readOnlyMessage: { value: "The agent is mid-change. Take over to edit." } });
    }, [locked, m]);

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

    async function save(force = false) {
        const pending = dirty.filter((p) => models.current.has(p));
        if (pending.length === 0 || locked) return;
        const files = pending.map((p) => ({ path: p, content: models.current.get(p)!.getValue(), base: base.current.get(p) ?? null }));
        setStatus({ kind: "saving" });
        try {
            const r = await saveFiles.mutateAsync({ files, force });
            for (const f of files) base.current.set(f.path, f.content);
            setConflicts((c) => Object.fromEntries(Object.entries(c).filter(([p]) => !pending.includes(p))));
            recomputeDirty();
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
    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center gap-1 border-b px-3 py-1.5">
                <Tabs className="min-w-0 overflow-x-auto" value={path} onValueChange={(v) => setSelected(v as string)}>
                    <TabsList variant="line" size="sm" aria-label="Files">
                        {paths.map((p) => (
                            <TabsTrigger key={p} value={p} className="font-mono">
                                {p}
                                {dirty.includes(p) && <span className="text-brand">•</span>}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </Tabs>
                <WithTooltip label="New file">
                    <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="New file"
                        disabled={!m || locked || status?.kind === "saving"}
                        onClick={() => setNewFile("")}
                    >
                        <FilePlus />
                    </Button>
                </WithTooltip>
                <div className="ml-auto flex items-center gap-1.5">
                    <StatusText status={status} />
                    {dirty.length > 0 && !locked && (
                        <Button size="sm" variant="ghost" onClick={discard}>
                            Discard
                        </Button>
                    )}
                    <WithTooltip label="Save and build" shortcut={`${MOD_KEY}S`}>
                        <Button size="sm" onClick={() => void save()} disabled={dirty.length === 0 || locked || status?.kind === "saving"}>
                            {status?.kind === "saving" ? <Spinner /> : <Save />}
                            Save
                        </Button>
                    </WithTooltip>
                    {onClose && (
                        <WithTooltip label="Close the code" shortcut={`${MOD_KEY}E`}>
                            <Button variant="ghost" size="icon-sm" aria-label="Close the code" className="text-muted-foreground" onClick={onClose}>
                                <X />
                            </Button>
                        </WithTooltip>
                    )}
                </div>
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
                        Create file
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
                <div ref={host} className="absolute inset-0" data-testid="code-editor" />
                {!m && (
                    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                        <Spinner className="mr-1.5 size-3.5" /> Loading editor…
                    </div>
                )}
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

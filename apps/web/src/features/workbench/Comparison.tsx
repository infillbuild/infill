import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box3, Vector3 } from "three";
import { ArrowRight, GitCompareArrows, Minus, Plus, X } from "lucide-react";
import { checkChanges, describeChange, partChanges, partColors as colorsOf, type Comparison, type MeshPayload, type ValueChange } from "@infill/schemas";
import { COMPARISON_COLORS as colors, type DisplayOptions, type Section } from "@infill/scene";
import { Button } from "@infill/ui/components/button";
import { request } from "@/api/client";
import { meshQuery, useTimeline } from "@/api/projects";
import { Segmented } from "@/components/segmented";
import { FloatingBar } from "@/components/floating-bar";
import type { InspectorTab } from "./inspector/Inspector";
import type { Tool } from "./store";

export type Pair = { from: number; to: number };
type Mode = NonNullable<DisplayOptions["comparison"]>["mode"];
type Layers = NonNullable<DisplayOptions["comparison"]>["layers"];

function combine(left: MeshPayload, right: MeshPayload, d: Comparison) {
    const mesh: MeshPayload = { instances: [], parts: [], plates: [], bbox: null };
    const layers: Layers = {};
    const bounds = new Box3();
    for (const box of [left.bbox, right.bbox]) if (box) bounds.union(new Box3(new Vector3(...box.min), new Vector3(...box.max)));
    if (!bounds.isEmpty()) mesh.bbox = { min: bounds.min.toArray(), max: bounds.max.toArray() };
    const partColors: Record<string, string> = Object.create(null);
    for (const [before, source] of [
        [true, left],
        [false, right],
    ] as const) {
        const prefix = before ? "before/" : "after/";
        const sourceColors = colorsOf(source);
        for (const p of source.parts) {
            const change = d.parts.find((c) => (before ? (c.previousName ?? c.name) : c.name) === p.name);
            const name = change?.name ?? p.name;
            const style = change?.kind === "added" || change?.kind === "removed" ? change.kind : change ? "changed" : "same";
            // Suppress coincident copies in overlay, even when other copies moved.
            const sharedCopies: string[] = [];
            if (change?.geometry === "same") {
                const changed = new Set(change.placements?.map((c) => (before ? c.before : c.after)?.name));
                for (const copy of source.instances) if (copy.part === p.name && !changed.has(copy.name)) sharedCopies.push(copy.name);
            }
            layers[prefix + p.name] = { name, before, style, sharedCopies };
            const color = sourceColors[p.name]!;
            partColors[name] = color;
            mesh.parts.push({ ...p, name: prefix + p.name, color });
        }
        for (const copy of source.instances) mesh.instances.push({ ...copy, part: prefix + copy.part });
    }
    return { mesh, layers, partColors };
}

// Keep comparison tools and selection separate from the user's working view.
export function useComparison(projectId: string, pair: Pair | undefined, after: MeshPayload | undefined, afterFailed: boolean) {
    const from = pair?.from ?? 0,
        to = pair?.to ?? 0;
    const left = useQuery({ ...meshQuery(projectId, from), enabled: !!pair });
    const result = useQuery({
        queryKey: ["compare", projectId, from, to],
        queryFn: ({ signal }) => request<Comparison>("GET", "/api/projects/" + projectId + "/compare?from=" + from + "&to=" + to, undefined, signal),
        enabled: !!pair,
        staleTime: "static",
        retry: false,
    });
    const data = useMemo(() => (left.data && after && result.data ? combine(left.data, after, result.data) : null), [left.data, after, result.data]);
    const [tab, setTab] = useState<InspectorTab>("inspect");
    const [focus, setFocus] = useState<string | null>(null);
    const [mode, setMode] = useState<Mode>("overlay");
    const [peek, setPeek] = useState(false);
    const [section, setSection] = useState<Section | null>(null);
    const [tool, setTool] = useState<Tool>("select");
    const key = from + "-" + to;
    const [last, setLast] = useState(key);
    if (key !== last) {
        setLast(key);
        setFocus(null);
        setMode("overlay");
        setPeek(false);
        setTool("select");
        setSection(null);
        if (!pair) setTab("inspect");
    }
    useEffect(() => {
        if (!peek) return;
        const release = () => setPeek(false);
        window.addEventListener("blur", release);
        return () => window.removeEventListener("blur", release);
    }, [peek]);
    const shown = peek ? "before" : mode;
    const display = useMemo<DisplayOptions>(
        () => ({ comparison: { mode: shown, layers: data?.layers ?? {}, focus: focus ?? undefined } }),
        [shown, data, focus],
    );
    if (!pair) return;
    const delta = result.data;
    function select(name: string | null) {
        setFocus(name);
        if (name) {
            setTab("inspect");
            const kind = delta?.parts.find((p) => p.name === name)?.kind;
            if ((kind === "removed" && mode === "after") || (kind === "added" && mode === "before")) changeMode("overlay");
        }
    }
    function changeMode(next: Mode) {
        if (next === "overlay") setTool("select");
        setMode(next);
    }
    function changeTool(next: Tool) {
        if (next === "measure" && mode === "overlay") setMode("after");
        setPeek(false);
        setTool(next);
    }
    const error = left.error || afterFailed || result.error;
    return {
        pair,
        key,
        tab,
        setTab,
        focus,
        select,
        mode: shown,
        changeMode,
        setPeek,
        tool,
        changeTool,
        section,
        setSection,
        display,
        delta,
        data,
        message: error ? "Couldn’t load both versions. Choose another pair." : !data ? "Loading comparison…" : null,
    };
}
export type Review = NonNullable<ReturnType<typeof useComparison>>;

export function ComparisonBar({ projectId, pair, onCompare }: { projectId: string; pair: Pair; onCompare: (pair?: Pair) => void }) {
    const { from, to } = pair;
    const timeline = useTimeline(projectId);
    const entries = timeline.data?.pages.flat() ?? [];
    const summaries = new Map(entries.map((e) => [e.seq, e.summary]));
    const versions = Array.from(new Set([from, to, ...entries.map((v) => v.seq)])).toSorted((a, b) => b - a);
    function picker(key: keyof Pair) {
        return (
            <select
                aria-label={key === "from" ? "Before version" : "After version"}
                className="h-7 w-16 truncate rounded-md bg-muted px-1.5 text-xs font-medium"
                title={summaries.get(pair[key])}
                value={pair[key]}
                onChange={(e) => {
                    const value = Number(e.target.value);
                    if (!value) {
                        void timeline.fetchNextPage();
                        return;
                    }
                    onCompare({ ...pair, [key]: value });
                    e.currentTarget.blur();
                }}
            >
                {versions.map((v) => (
                    <option key={v} disabled={v === pair[key === "from" ? "to" : "from"]} value={v}>
                        v{v}
                        {v !== pair[key] && summaries.has(v) ? " · " + summaries.get(v) : ""}
                    </option>
                ))}
                {timeline.hasNextPage && <option value={0}>Load earlier versions…</option>}
            </select>
        );
    }

    return (
        <FloatingBar className="h-9.5 gap-1.5 pl-2 text-xs">
            <GitCompareArrows className="size-3.5 text-muted-foreground" />
            <span className="hidden @2xl:inline">Comparing</span>
            {picker("from")}
            <ArrowRight className="size-3.5 text-muted-foreground" />
            {picker("to")}
            <Button variant="ghost" size="icon-xs" aria-label="Close comparison" title="Close comparison (Esc)" onClick={() => onCompare()}>
                <X />
            </Button>
        </FloatingBar>
    );
}

export function ComparisonModes({ review }: { review: Review }) {
    return (
        <FloatingBar className="h-9.5">
            <Segmented
                variant="plain"
                aria-label="Comparison mode"
                value={review.mode}
                onValueChange={review.changeMode}
                options={[
                    { value: "before", label: "Before" },
                    { value: "after", label: "After" },
                    { value: "overlay", label: "Overlay" },
                ]}
            />
        </FloatingBar>
    );
}
export function ComparisonLegend() {
    return (
        <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-md border bg-card/95 px-2.5 py-2 text-xs font-medium text-foreground">
            <span className="flex items-center gap-1.5">
                <Plus
                    aria-hidden
                    className="size-4 rounded-sm p-0.5 text-black"
                    strokeWidth={3.5}
                    style={{ backgroundColor: colors.added, backgroundImage: "repeating-linear-gradient(-45deg, transparent 0 4px, #00000033 4px 5.5px)" }}
                />
                Added
            </span>
            <span className="flex items-center gap-1.5">
                <Minus
                    aria-hidden
                    className="size-4 rounded-sm p-0.5 text-black"
                    strokeWidth={3.5}
                    style={{ backgroundColor: colors.removed, backgroundImage: "repeating-linear-gradient(45deg, transparent 0 4px, #50000040 4px 5.5px)" }}
                />
                Removed
            </span>
        </div>
    );
}
export function Changes({ review }: { review: Review }) {
    const { delta: d, focus, select } = review;
    if (!d || review.message)
        return (
            <p role="status" className="p-4 text-xs text-muted-foreground">
                {review.message}
            </p>
        );
    const parts = focus ? d.parts.filter((p) => p.name === focus) : d.parts;
    const printing = focus ? d.printing.filter((c) => c.part === focus) : d.printing;
    const parameters = focus ? [] : d.parameters;
    const checks = focus ? d.checks.filter((c) => c.before?.part === (parts[0]?.previousName ?? focus) || c.after?.part === focus) : d.checks;
    return (
        <div className="text-xs break-words">
            <h2 className="border-b px-4 py-3 text-sm font-medium">
                Changes{" "}
                <span className="ml-1 font-normal text-muted-foreground">
                    v{d.from} → v{d.to}
                </span>
            </h2>
            {focus && (
                <button
                    className="flex w-full items-center justify-between gap-2 border-b px-4 py-2 text-left hover:bg-muted"
                    onClick={() => select(null)}
                    aria-label="Show all changes"
                >
                    <span className="truncate">{focus}</span>
                    <X className="size-3.5" />
                </button>
            )}
            {d.notes.map((n) => (
                <p className="border-b p-4 text-warning" key={n}>
                    {n}
                </p>
            ))}
            {!parts.length && !checks.length && !parameters.length && !printing.length && (
                <p className="p-4 text-muted-foreground">{focus ? "No tracked changes to this part." : "No tracked changes between these versions."}</p>
            )}
            {!!checks.length && (
                <section className="space-y-3 border-b p-4">
                    <h3 className="font-semibold">Checks</h3>
                    {checks.map((c) => {
                        const { label, result, target } = checkChanges(c);
                        return (
                            <div key={c.id} className="space-y-1">
                                <div className="flex flex-wrap justify-between gap-x-2 font-medium">
                                    <span>{c.title}</span>
                                    <span className={c.regressed ? "text-destructive" : "text-muted-foreground"}>{label}</span>
                                </div>
                                <p className="text-muted-foreground">{target}</p>
                                <p className={c.after?.result.status === "fail" || c.after?.result.status === "error" ? "text-destructive" : ""}>{result}</p>
                                {c.after?.result.detail && <p className="text-muted-foreground">{c.after.result.detail}</p>}
                            </div>
                        );
                    })}
                </section>
            )}
            {focus && parts[0] && (
                <section className="border-b p-4">
                    <span className="font-medium">{partChanges(parts[0])}</span>
                    <Values rows={parts[0].changes} />
                </section>
            )}
            {!focus && !!parts.length && (
                <section className="border-b p-2">
                    <h3 className="p-2 font-semibold">Parts</h3>
                    {parts.map((p) => (
                        <button key={p.name} className="block w-full rounded-md p-2 text-left hover:bg-muted" onClick={() => select(p.name)}>
                            <span className="block font-medium">{p.name}</span>
                            <span className="block text-muted-foreground">{partChanges(p)}</span>
                            <Values rows={p.changes} />
                        </button>
                    ))}
                </section>
            )}
            {(
                [
                    ["Parameters", parameters],
                    ["Printing", printing],
                ] as const
            ).map(
                ([title, rows]) =>
                    rows.length > 0 && (
                        <section key={title} className="border-b p-4">
                            <h3 className="mb-2 font-semibold">{title}</h3>
                            <Values rows={rows} />
                        </section>
                    ),
            )}
        </div>
    );
}
function Values({ rows }: { rows: ValueChange[] }) {
    return rows.map((c, i) => (
        <span key={i} className="mt-1 flex flex-wrap justify-between gap-x-2">
            <span className="text-muted-foreground">{c.name}</span>
            <span className="tabular-nums">{describeChange(c)}</span>
        </span>
    ));
}

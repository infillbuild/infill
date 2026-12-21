import { toast } from "sonner";
import { useWorkbench } from "../store";
import { evaluateBuiltin } from "@infill/schemas/checks";
import { useState } from "react";
import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleX, Pencil, Plus, Trash2 } from "lucide-react";
import {
    checkLabel,
    checkChanges,
    type Comparison,
    measurements,
    printedParts,
    rules,
    type RequirementAction,
    type RequirementReport,
    type RequirementInput,
    type RequirementCheck,
    type VersionSummary,
} from "@infill/schemas";
import { Button } from "@infill/ui/components/button";
import { useEditRequirements } from "@/api/projects";
import { errorMessage } from "@/api/client";

type Row = RequirementReport["items"][number];
type Draft = { item?: Row; revision: number; seq: number | null };
const statuses = {
    pass: [CircleCheck, "Passed", "text-success"],
    fail: [CircleX, "Failed", "text-destructive"],
    pending: [CircleDashed, "Awaiting build", "text-muted-foreground"],
    inconclusive: [CircleHelp, "Inconclusive", "text-warning"],
    error: [CircleAlert, "Error", "text-destructive"],
} as const;

export function RequirementsTab({
    projectId,
    report,
    version,
    historical,
    readOnly,
    selected,
    comparison,
}: {
    projectId: string;
    report?: RequirementReport;
    version: VersionSummary | null;
    historical: boolean;
    /** Shared with the caller to view: the checks show, and nothing changes them. */
    readOnly: boolean;
    comparison?: Comparison;
    selected?: string;
}) {
    const goTo = useWorkbench((s) => s.goTo);
    const codeOpen = useWorkbench((s) => s.codeOpen);
    const edit = useEditRequirements(projectId);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [removing, setRemoving] = useState<string | null>(null);
    const items = report?.items ?? [];
    const revision = report?.revision ?? 0;
    const passed = items.filter((i) => i.result.status === "pass").length;
    const busy = edit.isPending;
    const locked = historical || readOnly;
    function submit(change: RequirementAction) {
        edit.mutate(
            { change, version: draft ? draft.seq : (version?.seq ?? null), revision: draft?.revision ?? revision },
            {
                onSuccess: () => {
                    setDraft(null);
                    setRemoving(null);
                },
            },
        );
    }
    function open(next: Draft | null) {
        edit.reset();
        setRemoving(null);
        setDraft(next);
    }
    return (
        <div className="text-xs">
            <div className="flex items-center justify-between gap-1 px-3 pt-3">
                <h3 className="text-sm font-medium">{draft ? (draft.item ? "Edit check" : "New check") : "Design checks"}</h3>
                {!locked && !draft && (
                    <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || !!report?.unbuiltFiles?.length}
                        onClick={() => open({ revision, seq: version?.seq ?? null })}
                    >
                        <Plus /> Add
                    </Button>
                )}
            </div>
            {comparison ? (
                <p className="px-3 pt-2 text-muted-foreground">
                    v{comparison.to} compared with v{comparison.from}
                </p>
            ) : (
                historical && <p className="px-3 pt-2 text-muted-foreground">Saved at build time. Return to the latest version to edit.</p>
            )}
            {!historical && !!report?.unbuiltFiles?.length && <p className="px-3 pt-2 text-warning">Unbuilt edits. Build to update these checks.</p>}
            {!draft &&
                (comparison
                    ? comparison.checks.filter((c) => !c.after).map((c) => ({ id: c.id, title: c.title, kind: c.kind, previousTarget: c.before?.target }))
                    : report?.changes
                )?.map((c) => (
                    <p key={c.id} className="px-3 pt-2 text-muted-foreground">
                        {c.kind === "removed" ? "Removed" : c.kind === "changed" ? "Changed" : "Could not verify"} · {c.title} (previously {c.previousTarget})
                    </p>
                ))}
            {!draft && items.length > 0 && (
                <div className="space-y-2 p-3" aria-live="polite">
                    <div className="flex justify-between text-muted-foreground">
                        <span>
                            {passed} of {items.length} passed
                        </span>
                        <span>{version ? "v" + version.seq : "Awaiting build"}</span>
                    </div>
                </div>
            )}
            {busy && (
                <p role="status" className="px-3 py-1 text-muted-foreground">
                    Updating checks…
                </p>
            )}
            {edit.isError && (
                <p className="p-3 text-destructive" role="alert">
                    {errorMessage(edit.error)}
                </p>
            )}
            {draft && (
                <RequirementForm
                    item={draft.item}
                    version={version}
                    selected={selected}
                    busy={busy}
                    cancel={() => open(null)}
                    save={(item) => submit({ action: "save", id: draft.item?.id, item })}
                />
            )}
            {!items.length && !draft && !report?.unbuiltFiles?.length && (
                <div className="space-y-3 p-3 text-muted-foreground">
                    {historical ? (
                        <p>No checks saved with this build.</p>
                    ) : readOnly ? (
                        <p>No design checks yet.</p>
                    ) : (
                        <p>Tell your agent what needs to fit, or use Add to set a limit. Checks run automatically on every build.</p>
                    )}
                </div>
            )}
            {!draft &&
                items.map((i) => {
                    const { result: r, check: c, id } = i;
                    const change = comparison?.checks.find((entry) => entry.id === id);
                    const [Icon, label, color] = statuses[r.status];
                    const unit = c.kind === "measure" ? measurements[c.metric].unit : "";
                    const editable = !locked && !report?.unbuiltFiles?.length;
                    return (
                        <div key={id} className="flex items-start gap-2 border-t p-3">
                            <Icon aria-label={label} className={"mt-0.5 size-4 shrink-0 " + color} />
                            <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                                <div className="font-medium">{i.title}</div>
                                {change && (
                                    <p className={change.regressed ? "text-destructive" : "text-muted-foreground"}>
                                        {checkChanges(change).label}
                                        {change.kind === "changed" && change.before?.target !== change.after?.target ? " · was " + change.before?.target : ""}
                                    </p>
                                )}
                                {c.kind !== "python" && checkLabel(c) !== i.title && <div className="text-muted-foreground">{checkLabel(c)}</div>}
                                <div className={color}>
                                    {label}
                                    {r.actual != null && " · " + Number(r.actual.toPrecision(8)) + " " + unit}
                                    {r.detail && " · " + (r.status === "error" && !codeOpen ? "Ask your agent to review this check." : r.detail)}
                                </div>
                                {["fail", "error", "inconclusive"].includes(r.status) && (
                                    <Button
                                        size="xs"
                                        variant="outline"
                                        title="Copy a request to paste into your agent"
                                        onClick={async () => {
                                            const message = `Please investigate the check ${JSON.stringify(i.title)} in Infill project ${projectId} on v${version?.seq}. Use get_project and list_checks to compare with the latest version, preserve the requested limits, and verify the result with a build.`;
                                            try {
                                                await navigator.clipboard.writeText(message);
                                                toast.success("Copied. Paste this request into your agent.");
                                            } catch {
                                                toast.error("Could not copy the request.");
                                            }
                                        }}
                                    >
                                        Copy for agent
                                    </Button>
                                )}
                                {r.regressionFrom && <p className="text-destructive">Passed on v{r.regressionFrom}</p>}
                                {codeOpen && editable && i.source && (
                                    <Button size="xs" variant="outline" onClick={() => goTo(i.source!.file, i.source!.line)}>
                                        {i.source.file} · {i.source.line}
                                    </Button>
                                )}
                                {editable && removing === id && (
                                    <div className="flex gap-1">
                                        <Button variant="destructive" size="xs" disabled={busy} onClick={() => submit({ action: "remove", id })}>
                                            Remove check
                                        </Button>
                                        <Button variant="ghost" size="xs" onClick={() => setRemoving(null)}>
                                            Cancel
                                        </Button>
                                    </div>
                                )}
                            </div>
                            {editable && c.kind !== "python" && (!i.source || i.source.expression) && (
                                <div className="flex text-muted-foreground">
                                    <Button
                                        size="icon-xs"
                                        variant="ghost"
                                        aria-label={"Edit " + i.title}
                                        disabled={busy}
                                        onClick={() => open({ revision, item: i, seq: version?.seq ?? null })}
                                    >
                                        <Pencil />
                                    </Button>
                                    <Button size="icon-xs" variant="ghost" aria-label={"Remove " + i.title} disabled={busy} onClick={() => setRemoving(id)}>
                                        <Trash2 />
                                    </Button>
                                </div>
                            )}
                        </div>
                    );
                })}
        </div>
    );
}

const field = "mt-1 block h-8 w-full min-w-0 border bg-background px-2 text-xs text-foreground focus-visible:outline-ring";
type Metric = keyof typeof measurements | keyof typeof rules;
function metricOf(check?: RequirementCheck): Metric {
    if (!check || check.kind === "python") return "width";
    if (check.kind === "measure") return check.metric;
    if (check.kind === "rule") return check.rule;
    return check.kind;
}

function RequirementForm({
    item,
    version,
    selected,
    busy,
    cancel,
    save,
}: {
    item?: Row;
    version: VersionSummary | null;
    selected?: string;
    busy: boolean;
    cancel: () => void;
    save: (input: RequirementInput) => void;
}) {
    const c = item?.check;
    const initial = c && "target" in c ? c.target : undefined;
    const [metric, setMetric] = useState(metricOf(c));
    const [part, setPart] = useState(c ? ("part" in c ? c.part : "") : selected);
    const [title, setTitle] = useState(item?.title ?? "");
    const [op, setOp] = useState(initial?.op ?? "lte");
    const [value, setValue] = useState(initial ? String(initial.value) : "");
    const [tolerance, setTolerance] = useState(initial?.op === "eq" ? String(initial.tolerance) : metric === "copies" || metric === "plates" ? "0" : "0.1");
    const scoped = metric !== "plates" && metric !== "joints";
    // The form's checks are about printed parts. A check an agent wrote for a part of another kind keeps its part, named
    // for what it is; only a name no part has is missing.
    const parts = version ? printedParts(version.parts).map((p) => p.name) : [];
    const other = part && !parts.includes(part) ? version?.parts.find((p) => p.name === part) : undefined;
    const numeric = metric in measurements;
    const unit = numeric ? measurements[metric as keyof typeof measurements].unit : "";
    function definition(): RequirementCheck {
        const scope = part ? { part } : {};
        const target = op === "eq" ? { op, value: Number(value), tolerance: Number(tolerance) } : { op, value: Number(value) };
        switch (metric) {
            case "joints":
                return { kind: "joints" };
            case "supports":
            case "fits":
                return { kind: "rule", rule: metric, ...scope };
            case "plates":
                return { kind: "plates", target };
            default:
                return { kind: "measure", metric, target, ...scope };
        }
    }
    const check = definition();
    const preview = version ? evaluateBuiltin(check, version) : undefined;
    const current = preview?.actual;
    const fallback = numeric ? measurements[metric as keyof typeof measurements].label : rules[metric as keyof typeof rules];
    return (
        <form
            className="my-2 space-y-3 border-y bg-muted/25 p-3"
            onSubmit={(e) => {
                e.preventDefault();
                if (!busy) save({ check, title: title.trim() || fallback });
            }}
        >
            <label className="block">
                Check
                <select
                    className={field}
                    value={metric}
                    onChange={(e) => {
                        const next = e.target.value as Metric;
                        setMetric(next);
                        setValue("");
                        setOp(next === "wall" || next === "copies" ? "gte" : "lte");
                        setTolerance(next === "copies" || next === "plates" ? "0" : "0.1");
                    }}
                >
                    {Object.entries(measurements).map(([key, m]) => (
                        <option key={key} value={key}>
                            {m.label}
                        </option>
                    ))}
                    {Object.entries(rules).map(([key, label]) => (
                        <option key={key} value={key}>
                            {label}
                        </option>
                    ))}
                </select>
            </label>
            {scoped && (
                <label className="block">
                    Apply to
                    <select className={field} value={part ?? ""} onChange={(e) => setPart(e.target.value)}>
                        <option value="">{["width", "depth", "height", "copies"].includes(metric) ? "Whole assembly" : "All parts"}</option>
                        {part && !parts.includes(part) && (
                            <option value={part}>
                                {part} ({other ? other.kind : "missing"})
                            </option>
                        )}
                        {parts.map((p) => (
                            <option key={p} value={p}>
                                {p}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {current != null && (
                <div className="flex items-center justify-between gap-1 text-muted-foreground">
                    <span>
                        v{version?.seq} · {current} {unit}
                    </span>
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                            setValue(String(current));
                            setOp("eq");
                        }}
                    >
                        Keep this value
                    </Button>
                </div>
            )}
            {numeric && (
                <div className="flex gap-2">
                    <label className="min-w-0 flex-1">
                        Limit
                        <select className={field} value={op} onChange={(e) => setOp(e.target.value as typeof op)}>
                            <option value="lte">At most</option>
                            <option value="gte">At least</option>
                            <option value="eq">Equal ±</option>
                        </select>
                    </label>
                    <label className="w-20">
                        Target {unit}
                        <input
                            type="number"
                            className={field}
                            min="0"
                            step={unit ? "any" : 1}
                            required
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                        />
                    </label>
                    {op === "eq" && (
                        <label className="w-16">
                            ± {unit}
                            <input
                                type="number"
                                className={field}
                                min="0"
                                step={unit ? "any" : 1}
                                required
                                value={tolerance}
                                onChange={(e) => setTolerance(e.target.value)}
                            />
                        </label>
                    )}
                </div>
            )}
            {preview && (!numeric || value || preview.detail) && (
                <p aria-live="polite" className={statuses[preview.status][2]}>
                    {preview.status === "pass" ? "Passes on this version" : preview.status === "fail" ? "Fails on this version" : statuses[preview.status][1]}
                    {preview.detail && " · " + preview.detail}
                </p>
            )}
            {scoped && part && ["width", "depth", "height"].includes(metric) && (
                <p className="text-muted-foreground">Measured in the part’s own axes before placement.</p>
            )}
            <label className="block">
                Name (optional)
                <input className={field} maxLength={200} value={title} placeholder={fallback} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="flex justify-end gap-1">
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>
                    Cancel
                </Button>
                <Button type="submit" size="sm" disabled={busy}>
                    {item ? "Save" : "Add check"}
                </Button>
            </div>
        </form>
    );
}

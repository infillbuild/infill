import { JointVerdict } from "@/features/workbench/JointVerdict";
import type { VersionSummary, Comparison } from "@infill/schemas";
import { AlertTriangle, LayoutGrid } from "lucide-react";
import { PanelSection } from "@/components/panel";
import { WithTooltip } from "@/components/WithTooltip";
import { cn } from "@/lib/utils";

/**
 * The left panel: the model's structure. In Model mode its parts and joints, in Print mode its plates and what is on them.
 * Picking a part here selects it on the stage and in the inspector.
 */
export function ModelTree({
    version,
    comparison,
    mode,
    partColors,
    selectedPart,
    onSelectPart,
    plate,
    onPlate,
}: {
    version: VersionSummary;
    comparison?: Comparison;
    mode: "model" | "print";
    partColors: Record<string, string>;
    selectedPart: string | null;
    onSelectPart: (part: string | null) => void;
    plate: number;
    onPlate: (index: number) => void;
}) {
    const toggle = (part: string) => onSelectPart(selectedPart === part ? null : part);
    const warningFor = (name: string) => {
        const p = version.parts.find((x) => x.name === name);
        if (!p) return undefined;
        if (!p.valid) return "Invalid solid";
        if (!p.fitsBuildVolume) return "Too big for the printer";
        if (p.supports === "needed") return "Needs supports";
        return undefined;
    };

    const removed = comparison?.parts.filter((p) => p.kind === "removed") ?? [];
    if (mode === "print") {
        const plates = version.plates;
        return (
            <div className="min-h-0 flex-1 overflow-y-auto">
                <PanelSection title="Plates" count={plates.length}>
                    <ul className="space-y-0.5">
                        {plates.map((p) => (
                            <li key={p.index}>
                                <button
                                    type="button"
                                    onClick={() => onPlate(p.index)}
                                    aria-current={plate === p.index}
                                    className={cn(
                                        "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                                        plate === p.index && "bg-brand/10 hover:bg-brand/15",
                                    )}
                                >
                                    <LayoutGrid className="size-3.5 text-muted-foreground" />
                                    <span className="flex-1 font-medium">Plate {p.index}</span>
                                    <span className="text-muted-foreground tabular-nums">
                                        {p.material ? `${p.material} · ` : ""}
                                        {p.items.reduce((n, it) => n + it.count, 0)} pcs
                                    </span>
                                </button>
                                {plate === p.index && (
                                    <ul className="mt-0.5 mb-1 ml-3 border-l pl-2">
                                        {p.items.map((it) => (
                                            <TreeRow
                                                key={it.part}
                                                name={it.part}
                                                color={partColors[it.part]}
                                                count={`×${it.count}`}
                                                selected={selectedPart === it.part}
                                                onClick={() => toggle(it.part)}
                                                warning={warningFor(it.part)}
                                            />
                                        ))}
                                    </ul>
                                )}
                            </li>
                        ))}
                    </ul>
                </PanelSection>
            </div>
        );
    }

    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <PanelSection title="Parts" count={version.parts.length + removed.length}>
                <ul>
                    {version.parts.map((p) => (
                        <TreeRow
                            key={p.name}
                            change={comparison?.parts.find((c) => c.name === p.name)?.kind}
                            name={p.name}
                            color={partColors[p.name]}
                            count={p.count === undefined ? undefined : `×${p.count}${p.spares ? `+${p.spares}` : ""}`}
                            selected={selectedPart === p.name}
                            onClick={() => toggle(p.name)}
                            warning={warningFor(p.name)}
                        />
                    ))}
                    {removed.map((p) => (
                        <TreeRow
                            key={p.name}
                            name={p.name}
                            color={partColors[p.name]}
                            change="removed"
                            selected={selectedPart === p.name}
                            onClick={() => toggle(p.name)}
                        />
                    ))}
                </ul>
            </PanelSection>
            {version.referenceParts.length > 0 && (
                <PanelSection
                    title="Reference"
                    count={version.referenceParts.length}
                    actions={<span className="text-xs text-muted-foreground">Not printed</span>}
                >
                    <ul>
                        {version.referenceParts.map((p) => (
                            <TreeRow
                                key={p.name}
                                reference
                                change={comparison?.parts.find((c) => c.name === p.name)?.kind}
                                name={p.name}
                                color={partColors[p.name]}
                                count={`×${p.count}`}
                                selected={selectedPart === p.name}
                                onClick={() => toggle(p.name)}
                            />
                        ))}
                    </ul>
                </PanelSection>
            )}
            {version.joints.length > 0 && (
                <PanelSection title="Joints" count={version.joints.length} collapsible>
                    <ul>
                        {version.joints.map((j, i) => {
                            const involved = selectedPart !== null && (j.a === selectedPart || j.b === selectedPart);
                            return (
                                <li
                                    key={`${j.a}:${j.b}:${j.kind}:${i}`}
                                    title={j.state}
                                    className={cn(
                                        "flex min-h-7 items-start gap-2 px-2 py-1.5 font-mono text-xs leading-snug font-medium",
                                        selectedPart !== null && !involved && "opacity-45",
                                        involved && "bg-muted",
                                    )}
                                >
                                    <JointVerdict joint={j} />
                                    <span className="min-w-0 flex-1">
                                        {j.a} <span className="text-muted-foreground">·</span> {j.b}
                                    </span>
                                    <span className="shrink-0 text-muted-foreground">{j.kind}</span>
                                </li>
                            );
                        })}
                    </ul>
                </PanelSection>
            )}
        </div>
    );
}

function TreeRow({
    name,
    color,
    count,
    selected,
    onClick,
    warning,
    change,
    reference = false,
}: {
    name: string;
    color: string | undefined;
    count?: string;
    selected: boolean;
    onClick: () => void;
    warning?: string;
    change?: Comparison["parts"][number]["kind"];
    /** A reference part: an outlined swatch, as it is see-through on the stage. */
    reference?: boolean;
}) {
    return (
        <li>
            <button
                type="button"
                onClick={onClick}
                aria-pressed={selected}
                className={cn(
                    "flex h-7 w-full items-center gap-2 px-2 text-left font-mono text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                    selected && "bg-brand/10 hover:bg-brand/15",
                )}
            >
                {reference ? (
                    <span className="size-2.5 shrink-0 border-[1.5px]" style={{ borderColor: color }} />
                ) : (
                    <span className="size-2.5 shrink-0 ring-1 ring-black/10 ring-inset" style={{ background: color }} />
                )}
                <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                </span>
                {change && (
                    <span
                        className={cn(
                            "shrink-0 font-sans text-[11px] font-normal text-muted-foreground",
                            change === "added" && "text-success",
                            change === "removed" && "text-destructive",
                        )}
                    >
                        {{ added: "Added", removed: "Removed", modified: "Changed", "likely rename": "Renamed?" }[change]}
                    </span>
                )}
                {warning && (
                    <WithTooltip label={warning}>
                        <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-label={warning} />
                    </WithTooltip>
                )}
                {count && <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{count}</span>}
            </button>
        </li>
    );
}

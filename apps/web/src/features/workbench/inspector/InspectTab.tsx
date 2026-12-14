import { useWorkbench } from "../store";
import { JointVerdict } from "@/features/workbench/JointVerdict";
import { profileKey } from "@infill/schemas";
import { useState } from "react";
import type { EntityRef, PartSummary, ProjectDetail, VersionSummary } from "@infill/schemas";
import { AlertTriangle, CircleX, X } from "lucide-react";
import type { ParamValue } from "@/api/projects";
import { NumberField } from "@/components/number-field";
import { PanelRow, PanelSection } from "@/components/panel";
import { Placeholder } from "@/components/Placeholder";
import { WithTooltip } from "@/components/WithTooltip";
import { Badge } from "@infill/ui/components/badge";
import { Button } from "@infill/ui/components/button";
import { ProjectPrinterPicker } from "@/features/profile/PrinterPicker";
import { Params } from "@/features/workbench/inspector/Params";
import { LockBanner } from "@/features/workbench/LockBanner";
import { SelectionDetails } from "@/features/workbench/viewport/ViewportPanels";
import { cn, mm } from "@/lib/utils";

type Props = {
    project: ProjectDetail;
    /** The version on screen. */
    version: VersionSummary | null;
    viewingSeq: number | null;
    mode: "model" | "print";
    plate: number;
    /** The selected part: picked in the tree, or the part of the picked entities. */
    part: PartSummary | null;
    partColor: string | undefined;
    onClearPart: () => void;
    /** Picked faces, edges and vertices, on the version they belong to. */
    selection: { target: { projectId: string; seq: number }; refs: EntityRef[] } | null;
    onCopyLink: () => void;
    overhangs: boolean;
    onOverhangs: (on: boolean) => void;
    onPreviewParam: (name: string, value: ParamValue | null) => void;
    onCommitParam: (name: string, value: ParamValue) => Promise<void>;
    now: number;
};

export function InspectTab(props: Props) {
    const { project, version, viewingSeq, mode, part, now } = props;
    if (!version) return <Placeholder title="No successful build yet" className="h-auto py-10" />;
    return (
        <>
            {project.editLock && !viewingSeq && (
                <div className="px-3 pt-3">
                    <LockBanner projectId={project.id} lock={project.editLock} now={now} />
                </div>
            )}
            {mode === "print" ? (
                <PlateSection {...props} version={version} />
            ) : part ? (
                <PartSection {...props} part={part} version={version} />
            ) : (
                <ParamsSection {...props} version={version} />
            )}
            <PrintCheck version={version} />
            <PanelSection title="Printer">
                {(viewingSeq || version.profileKey !== profileKey(project.profile)) && (
                    <p className="mb-2 text-xs text-warning">
                        v{version.seq} exports for {version.profile.printer.name} · {version.profile.material.name}. The project setting applies to new builds.
                    </p>
                )}
                <ProjectPrinterPicker project={project} />
            </PanelSection>
            {mode === "model" && !part && (
                <p className="px-3 pt-1 pb-4 text-xs text-muted-foreground">Select a part in the tree or click the model to inspect it.</p>
            )}
        </>
    );
}

function ParamsSection({ project, version, viewingSeq, onPreviewParam, onCommitParam }: Props & { version: VersionSummary }) {
    if (version.params.length === 0) return null;
    const disabled = viewingSeq
        ? `Viewing v${viewingSeq}. Go back to the latest version to change parameters.`
        : project.editLock
          ? "Read-only while the agent is mid-change."
          : null;
    return (
        <PanelSection title="Parameters" count={version.params.length}>
            <Params params={version.params} disabled={disabled} onPreview={onPreviewParam} onCommit={onCommitParam} />
        </PanelSection>
    );
}

function PartSection({
    part,
    partColor,
    onClearPart,
    version,
    selection,
    onCopyLink,
    overhangs,
    onOverhangs,
}: Props & { part: PartSummary; version: VersionSummary }) {
    const goTo = useWorkbench((s) => s.goTo);
    const showSource = useWorkbench((s) => s.codeOpen);
    const size = part.printSize;
    const copies = new Set(version.instances.filter((i) => i.part === part.name).map((i) => i.name));
    const joints = version.joints.filter((j) => copies.has(j.a) || copies.has(j.b));
    const facing = part.printDown === "-Z" ? "As modeled" : part.printDown === "+Z" ? "Upside down" : `On ${part.printDown}`;
    const thin = part.thinnestWall != null && part.minWall != null && part.thinnestWall < part.minWall;
    return (
        <>
            <div className="flex items-start gap-2 px-3 pt-3 pb-2.5">
                <span className="mt-1 size-3 shrink-0 ring-1 ring-black/10 ring-inset" style={{ background: partColor }} />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{part.name}</p>
                    <p className="text-xs text-muted-foreground">
                        {part.count} in the assembly{part.spares ? ` + ${part.spares} spare${part.spares === 1 ? "" : "s"}` : ""}
                    </p>
                </div>
                <WithTooltip label="Clear selection" shortcut="Esc">
                    <Button variant="ghost" size="icon-xs" aria-label="Clear selection" className="text-muted-foreground" onClick={onClearPart}>
                        <X />
                    </Button>
                </WithTooltip>
            </div>
            {showSource && part.source && (
                <Button className="mx-3 mb-2" size="xs" variant="outline" onClick={() => goTo(part.source!.file, part.source!.line)}>
                    Go to definition · {part.source.file}:{part.source.line}
                </Button>
            )}
            {(part.supports === "needed" || !part.valid || part.solids !== 1 || !part.fitsBuildVolume) && (
                <div className="flex flex-wrap gap-1 px-3 pb-2.5">
                    {part.supports === "needed" && <Badge variant="warning">Needs supports</Badge>}
                    {!part.fitsBuildVolume && <Badge variant="danger">Too big for the printer</Badge>}
                    {!part.valid && <Badge variant="danger">Invalid solid</Badge>}
                    {part.solids !== 1 && <Badge variant="warning">{part.solids} solids</Badge>}
                </div>
            )}
            {selection && selection.refs.length > 0 && (
                <PanelSection title={selection.refs.length === 1 ? "Selected" : `${selection.refs.length} selected`}>
                    <SelectionDetails target={selection.target} selection={selection.refs} onCopyLink={onCopyLink} />
                </PanelSection>
            )}
            <PanelSection title={part.printSize ? "Size as printed" : "Size"}>
                <div className="grid grid-cols-3 gap-1.5">
                    {(["X", "Y", "Z"] as const).map((axis, i) => (
                        <NumberField key={axis} prefix={axis} value={size[i]!} unit="mm" readOnly aria-label={`${axis} size`} />
                    ))}
                </div>
                <div className="mt-1.5">
                    <PanelRow label="Volume">{(part.volume / 1000).toFixed(2)} cm³</PanelRow>
                    {part.thinnestWall != null && (
                        <PanelRow label="Thinnest wall">
                            <span className={cn(thin && "text-warning")}>
                                {mm(part.thinnestWall)} mm{part.minWall != null && <span className="text-muted-foreground"> · min {mm(part.minWall)}</span>}
                            </span>
                        </PanelRow>
                    )}
                </div>
            </PanelSection>
            <PanelSection title="Print">
                <PanelRow label="Facing the plate">{facing}</PanelRow>
                <PanelRow label="Supports">{part.supports === "needed" ? "Needed" : part.supports === "optional" ? "Optional" : "None"}</PanelRow>
                {part.overhangArea != null && (
                    <div className="flex min-h-7 items-center justify-between gap-3 font-mono text-xs font-medium">
                        <span className="text-muted-foreground">Overhang</span>
                        <span className="flex items-center gap-2">
                            <span className={cn("tabular-nums", part.overhangArea > 0 && "text-warning")}>{Math.round(part.overhangArea)} mm²</span>
                            <Button variant="outline" size="xs" onClick={() => onOverhangs(!overhangs)}>
                                {overhangs ? "Hide" : "Show"}
                            </Button>
                        </span>
                    </div>
                )}
                {part.material && <PanelRow label="Material">{part.material}</PanelRow>}
            </PanelSection>
            {joints.length > 0 && (
                <PanelSection title="Joints" count={joints.length}>
                    <ul className="space-y-1.5 text-xs">
                        {joints.map((j, i) => (
                            <li key={`${j.a}:${j.b}:${j.kind}:${i}`} className="flex gap-2">
                                <JointVerdict joint={j} />
                                <span className="min-w-0">
                                    {copies.has(j.a) ? j.b : j.a} <span className="text-muted-foreground">· {j.kind}</span>
                                    <span className="block text-muted-foreground">{j.state}</span>
                                </span>
                            </li>
                        ))}
                    </ul>
                </PanelSection>
            )}
        </>
    );
}

function PlateSection({ version, plate }: Props & { version: VersionSummary }) {
    const summary = version.plates.find((p) => p.index === plate);
    if (!summary) return null;
    return (
        <PanelSection title={`Plate ${plate}`} actions={<span className="text-xs text-muted-foreground">of {version.plates.length}</span>}>
            <PanelRow label="Pieces">{summary.items.reduce((n, it) => n + it.count, 0)}</PanelRow>
            {summary.material && <PanelRow label="Material">{summary.material}</PanelRow>}
        </PanelSection>
    );
}

function PrintCheck({ version }: { version: VersionSummary }) {
    const tooBig = version.parts.filter((p) => !p.fitsBuildVolume);
    const supports = version.parts.filter((p) => p.supports === "needed");
    const clean = version.problems.length === 0 && version.warnings.length === 0;
    return (
        <PanelSection title="Print check" count={version.problems.length + version.warnings.length || undefined}>
            <ul className="grid justify-items-start gap-1.5 font-mono text-xs font-medium">
                {version.problems.map((p) => (
                    <CheckLine key={p} icon={<CircleX className="text-destructive" />}>
                        {p}
                    </CheckLine>
                ))}
                {tooBig.length === 0 && <CheckLine passed>Fits the printer</CheckLine>}
                {supports.length === 0 && <CheckLine passed>No supports needed</CheckLine>}
                {version.warnings.map((w) => (
                    <CheckLine key={w} icon={<AlertTriangle className="text-warning" />} long>
                        {w}
                    </CheckLine>
                ))}
                {clean && <CheckLine passed>No warnings</CheckLine>}
            </ul>
        </PanelSection>
    );
}

/** One finding. Long ones (the checks' warnings name every face) show three lines until clicked. */
function CheckLine({ icon, passed = false, long = false, children }: { icon?: React.ReactNode; passed?: boolean; long?: boolean; children: React.ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
        <li
            className={cn(
                "flex max-w-full gap-[7px] border border-input bg-background px-[9px] py-[5px] leading-snug [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0",
                // A short pass reads like a label on a drawing; a finding is a sentence to read, so it's in the text face.
                passed ? "items-center text-brand-text before:size-1.5 before:shrink-0 before:bg-brand before:content-['']" : "font-sans font-normal",
            )}
        >
            {icon}
            {long ? (
                <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className={cn("min-w-0 cursor-default text-left", !open && "line-clamp-3")}
                >
                    {children}
                </button>
            ) : (
                <span className="min-w-0">{children}</span>
            )}
        </li>
    );
}

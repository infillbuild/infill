// Overlays on the viewport: section control, measurement readout, selection panel, context menu, copied link.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { EntityRef } from "@infill/schemas";
import type { Axis, Section, Vec3 } from "@infill/scene";
import { ArrowLeftRight, Check, Copy, Link2, Ruler, X } from "lucide-react";
import { describeQuery } from "@/api/links";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@infill/ui/components/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@infill/ui/components/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@infill/ui/components/input-group";
import { Kbd } from "@infill/ui/components/kbd";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from "@infill/ui/components/dropdown-menu";
import { Slider } from "@infill/ui/components/slider";
import { Toggle } from "@infill/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@infill/ui/components/toggle-group";
import { Spinner } from "@infill/ui/components/spinner";
import { MOD_KEY } from "@/lib/platform";
import { cn, mm } from "@/lib/utils";

// shadcn Cards on a translucent surface, so the model shows through behind them.
const panel = "bg-card/90 text-xs backdrop-blur";

export function SectionPanel({
    section,
    bbox,
    onChange,
    className,
}: {
    section: Section;
    bbox: { min: Vec3; max: Vec3 };
    onChange: (s: Section) => void;
    className?: string;
}) {
    const i = section.axis === "x" ? 0 : section.axis === "y" ? 1 : 2;
    const lo = bbox.min[i];
    const hi = bbox.max[i];
    const step = Math.max(0.1, Math.round((hi - lo) / 400 / 0.1) * 0.1);
    const setAxis = (axis: Axis) => {
        const j = axis === "x" ? 0 : axis === "y" ? 1 : 2;
        onChange({ ...section, axis, offset: Math.round(((bbox.min[j] + bbox.max[j]) / 2) * 10) / 10 });
    };
    return (
        <Card size="sm" className={cn(panel, "flex-row items-center gap-2 p-1.5", className)}>
            <ToggleGroup variant="outline" size="sm" aria-label="Section axis" value={[section.axis]} onValueChange={([v]) => v && setAxis(v as Axis)}>
                {(["x", "y", "z"] as const).map((a) => (
                    <ToggleGroupItem
                        key={a}
                        value={a}
                        aria-label={`Cut along ${a.toUpperCase()}`}
                        className="h-6 min-w-6 px-1.5 font-mono text-xs font-semibold uppercase"
                    >
                        {a}
                    </ToggleGroupItem>
                ))}
            </ToggleGroup>
            <Slider
                aria-label="Section offset"
                min={lo}
                max={hi}
                step={step}
                value={section.offset}
                onValueChange={(v) => onChange({ ...section, offset: typeof v === "number" ? v : v[0]! })}
                className="w-40 data-horizontal:w-40"
            />
            <span className="w-20 text-right font-mono whitespace-nowrap tabular-nums">
                {section.axis.toUpperCase()} = {mm(section.offset)}
            </span>
            <WithTooltip label="Keep the other side">
                <Toggle
                    size="sm"
                    className="h-6 min-w-6 px-1.5 text-muted-foreground"
                    pressed={Boolean(section.flip)}
                    onPressedChange={(flip) => onChange({ ...section, flip })}
                    aria-label="Keep the other side"
                >
                    <ArrowLeftRight />
                </Toggle>
            </WithTooltip>
        </Card>
    );
}

export function MeasureReadout({ version, points, onClear, onClose }: { version?: number; points: Vec3[]; onClear: () => void; onClose: () => void }) {
    const [a, b] = points;
    const d = a && b ? ([b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Vec3) : null;
    return (
        <Card size="sm" className={cn(panel, "w-64 gap-2")}>
            <CardHeader>
                <CardTitle className="flex items-center gap-1.5 text-xs">
                    <Ruler className="size-3.5 text-brand" /> Measure{version ? " · v" + version : ""}
                </CardTitle>
                <CardAction>
                    <CloseButton label="Done" shortcut="Esc" onClick={onClose} />
                </CardAction>
            </CardHeader>
            <CardContent className="gap-0">
                {d ? (
                    <>
                        <div className="font-mono text-lg font-semibold tabular-nums">{fmt(Math.hypot(...d))} mm</div>
                        <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-muted-foreground tabular-nums">
                            <span>ΔX {fmt(d[0])}</span>
                            <span>ΔY {fmt(d[1])}</span>
                            <span>ΔZ {fmt(d[2])}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-muted-foreground">
                            <span>Click to start a new one</span>
                            <Button size="xs" variant="ghost" onClick={onClear}>
                                Clear
                            </Button>
                        </div>
                    </>
                ) : (
                    <p className="leading-snug text-muted-foreground">
                        {a ? "Click the second point." : "Click two points."} Snaps to vertices, edges and hole centers.
                    </p>
                )}
            </CardContent>
        </Card>
    );
}

/** The picked entities in a card on the stage (when the inspector, which normally shows them, is hidden). */
export function SelectionPanel({
    target,
    selection,
    onCopyLink,
    onClear,
}: {
    target: { projectId: string; seq: number };
    selection: EntityRef[];
    onCopyLink: () => void;
    onClear: () => void;
}) {
    return (
        <Card size="sm" className={cn(panel, "w-80 gap-2")}>
            <CardHeader>
                <CardTitle className="text-xs">{selection.length === 1 ? "Selected" : `${selection.length} selected`}</CardTitle>
                <CardAction>
                    <CloseButton label="Clear selection" shortcut="Esc" onClick={onClear} />
                </CardAction>
            </CardHeader>
            <CardContent>
                <SelectionDetails target={target} selection={selection} onCopyLink={onCopyLink} />
            </CardContent>
        </Card>
    );
}

/** What is selected, described by the worker, with the copy-link action. */
export function SelectionDetails({
    target,
    selection,
    onCopyLink,
}: {
    target: { projectId: string; seq: number };
    selection: EntityRef[];
    onCopyLink: () => void;
}) {
    // Ask once the selection settles (shift-clicking several entities makes one request).
    const [settled, setSettled] = useState({ target, selection });
    useEffect(() => {
        const t = setTimeout(() => setSettled({ target, selection }), 120);
        return () => clearTimeout(t);
    }, [target, selection]);
    const described = useQuery({
        ...describeQuery(settled.target.projectId, settled.target.seq, settled.selection),
        placeholderData: keepPreviousData,
    });
    // Descriptions line up with the selection by index, so only show ones made for exactly this selection.
    const current = settled.selection === selection && settled.target === target && !described.isPlaceholderData;
    const entities = current ? (described.data?.entities ?? null) : null;
    const error = current && described.error ? described.error.message : null;
    const shown = selection.slice(0, 4);
    return (
        <div className="flex flex-col gap-2.5 text-xs" data-testid="selection-panel">
            <ul className="space-y-1">
                {shown.map((ref, i) => {
                    const d = entities?.[i];
                    return (
                        <li key={`${ref.part}:${ref.instance ?? ""}:${ref.kind}:${ref.id}`} className="flex items-center gap-1.5 leading-snug">
                            <span className="min-w-0">
                                <span className="text-muted-foreground">{ref.instance ?? ref.part} · </span>
                                <span className="text-foreground/90">{d ? d.label : `${ref.kind} ${ref.id}`}</span>
                            </span>
                            {!d && !error && i === 0 && <Spinner className="size-3 shrink-0 text-muted-foreground" />}
                        </li>
                    );
                })}
                {selection.length > shown.length && <li className="text-muted-foreground">and {selection.length - shown.length} more</li>}
            </ul>
            {error && <p className="text-destructive">{error}</p>}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Button size="sm" variant="outline" onClick={onCopyLink}>
                    <Link2 /> Copy link for the agent
                    <Kbd>{MOD_KEY}L</Kbd>
                </Button>
                <span className="text-muted-foreground">Shift-click adds more</span>
            </div>
        </div>
    );
}

export function ContextMenu({
    x,
    y,
    canCopy,
    hasSelection,
    onCopyLink,
    onClearSelection,
    onMeasure,
    onClose,
}: {
    x: number;
    y: number;
    canCopy: boolean;
    hasSelection: boolean;
    onCopyLink: () => void;
    onClearSelection: () => void;
    onMeasure: () => void;
    onClose: () => void;
}) {
    // A dropdown anchored at the click, styled like shadcn's ContextMenu (which opens on its own and can't wait for the pick).
    // Base UI handles focus, keyboard and closing on outside clicks or Esc.
    return (
        <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
            <DropdownMenuTrigger
                nativeButton={false}
                render={<span aria-hidden className="pointer-events-none absolute size-0" style={{ left: x, top: y }} />}
            />
            <DropdownMenuContent align="start" sideOffset={0} className="w-auto min-w-36">
                <DropdownMenuItem disabled={!canCopy} onClick={onCopyLink}>
                    Copy link <DropdownMenuShortcut>{MOD_KEY}L</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!hasSelection} onClick={onClearSelection}>
                    Clear selection <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onMeasure}>
                    Measure <DropdownMenuShortcut>M</DropdownMenuShortcut>
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/**
 * After copy link: a confirmation, or, when the browser refused the clipboard, the link in a field to copy by hand.
 */
export function LinkCopied({ text, label, ok, onClose }: { text: string; label: string; ok: boolean; onClose: () => void }) {
    const input = useRef<HTMLInputElement>(null);
    const [copiedNow, setCopiedNow] = useState(false);
    const close = useEffectEvent(onClose);
    useEffect(() => {
        if (ok) {
            const t = setTimeout(() => close(), 3500);
            return () => clearTimeout(t);
        }
        input.current?.select();
    }, [ok]);
    if (ok) {
        return (
            <Card size="sm" role="status" className={cn(panel, "max-w-80 flex-row items-center gap-2 px-3 py-2")}>
                <Check className="size-3.5 shrink-0 text-success" />
                <span className="min-w-0 truncate">
                    Link copied · <span className="text-muted-foreground">{label}</span>
                </span>
            </Card>
        );
    }
    return (
        <Card size="sm" role="status" className={cn(panel, "w-80 gap-2")}>
            <CardHeader>
                <CardTitle className="flex items-center gap-1.5 text-xs">
                    <Link2 className="size-3.5 text-brand" /> Copy this link for the agent
                </CardTitle>
                <CardAction>
                    <CloseButton label="Close" onClick={onClose} />
                </CardAction>
            </CardHeader>
            <CardContent className="gap-1.5">
                <InputGroup className="h-8">
                    <InputGroupInput
                        ref={input}
                        readOnly
                        value={text}
                        aria-label="Link for the agent"
                        onFocus={(e) => e.target.select()}
                        className="font-mono text-[11px]"
                    />
                    <InputGroupAddon align="inline-end">
                        <InputGroupButton
                            variant="outline"
                            onClick={() => {
                                // The deprecated execCommand still works where the async clipboard API is denied (embedded browsers).
                                input.current?.select();
                                if (document.execCommand("copy")) setCopiedNow(true);
                                else
                                    void navigator.clipboard.writeText(text).then(
                                        () => setCopiedNow(true),
                                        () => undefined,
                                    );
                            }}
                        >
                            {copiedNow ? <Check /> : <Copy />}
                            {copiedNow ? "Copied" : "Copy"}
                        </InputGroupButton>
                    </InputGroupAddon>
                </InputGroup>
                <p className="text-muted-foreground">The browser didn't allow copying automatically.</p>
            </CardContent>
        </Card>
    );
}

/** The small close button in a panel's header, with its tooltip. */
function CloseButton({ label, shortcut, onClick }: { label: string; shortcut?: string; onClick: () => void }) {
    return (
        <WithTooltip label={label} shortcut={shortcut}>
            <Button variant="ghost" size="icon-xs" onClick={onClick} aria-label={label} className="text-muted-foreground">
                <X />
            </Button>
        </WithTooltip>
    );
}

function fmt(n: number): string {
    return (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
}

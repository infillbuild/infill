import { useRef, useState } from "react";
import type { Param } from "@infill/schemas";
import { WithTooltip } from "@/components/WithTooltip";
import { Checkbox } from "@infill/ui/components/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@infill/ui/components/input-group";
import { Label } from "@infill/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { Slider } from "@infill/ui/components/slider";
import { Spinner } from "@infill/ui/components/spinner";
import type { ParamValue } from "@/api/projects";
import { cn } from "@/lib/utils";

type Props = {
    params: Param[];
    /** Why the controls are read-only, if they are. */
    disabled: string | null;
    /** Live preview while dragging; null ends it. */
    onPreview: (name: string, value: ParamValue | null) => void;
    /** Release: rewrite the default in the code and build a version. */
    onCommit: (name: string, value: ParamValue) => Promise<void>;
};

/** Sliders and fields for the model's param() declarations. */
export function Params({ params, disabled, onPreview, onCommit }: Props) {
    return (
        <div className="space-y-3">
            {params.map((p) => (
                <ParamRow key={p.name} param={p} disabled={Boolean(disabled)} onPreview={onPreview} onCommit={onCommit} />
            ))}
            {disabled && <p className="text-xs text-muted-foreground">{disabled}</p>}
        </div>
    );
}

function ParamRow({ param, disabled, onPreview, onCommit }: { param: Param; disabled: boolean } & Pick<Props, "onPreview" | "onCommit">) {
    /** The value being dragged or typed, until the new version arrives with it. */
    const [draft, setDraft] = useState<ParamValue | null>(null);
    const [busy, setBusy] = useState(false);
    const [text, setText] = useState<string | null>(null);
    const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const value = draft ?? param.value;
    const numeric = typeof param.value === "number";
    const slider = numeric && param.min !== null && param.max !== null && param.max > param.min;
    const step = numeric ? stepFor(param) : 1;

    // A new version carries the committed value: drop the local draft.
    const [seenValue, setSeenValue] = useState(param.value);
    if (seenValue !== param.value) {
        setSeenValue(param.value);
        setDraft(null);
        setText(null);
    }

    async function commit(v: ParamValue) {
        clearTimeout(keyTimer.current);
        if (v === param.value) {
            setDraft(null);
            onPreview(param.name, null);
            return;
        }
        setDraft(v);
        setBusy(true);
        try {
            await onCommit(param.name, v);
        } catch {
            setDraft(null);
        } finally {
            setBusy(false);
        }
    }

    const clamp = (n: number) => Math.min(param.max ?? Infinity, Math.max(param.min ?? -Infinity, n));
    const commitText = () => {
        if (text === null) return;
        setText(null);
        if (numeric) {
            const n = Number(text.replace(",", "."));
            if (Number.isFinite(n)) void commit(roundTo(clamp(n), 1e-6));
        } else void commit(text);
    };

    // The doc reads better than the code name; the code name (what the agent and the code call it) is one hover away.
    const label = (
        <span className="flex min-w-0 items-center gap-1.5">
            <WithTooltip label={param.doc ? <span className="font-mono">{param.name}</span> : undefined} side="left">
                <Label
                    htmlFor={`param-${param.name}`}
                    className={cn("font-mono text-xs font-medium text-muted-foreground", slider ? "leading-snug" : "truncate")}
                >
                    {param.doc ?? param.name}
                </Label>
            </WithTooltip>
            {value !== param.default && <span className="size-1.5 shrink-0 bg-brand" title={`Changed from ${String(param.default)}`} />}
        </span>
    );
    const status = busy && <Spinner className="size-3 shrink-0 text-muted-foreground" />;

    if (typeof param.value === "boolean") {
        return (
            <div className="flex h-7 items-center justify-between gap-3">
                {label}
                <span className="flex items-center gap-1.5">
                    {status}
                    <Checkbox id={`param-${param.name}`} disabled={disabled} checked={Boolean(value)} onCheckedChange={(c) => void commit(c)} />
                </span>
            </div>
        );
    }

    if (param.choices?.length) {
        return (
            <div className="flex h-7 items-center justify-between gap-3">
                {label}
                <span className="flex items-center gap-1.5">
                    {status}
                    <Select
                        disabled={disabled}
                        value={String(value)}
                        onValueChange={(v) => {
                            const choice = param.choices!.find((c) => String(c) === v);
                            if (choice !== undefined) void commit(choice);
                        }}
                    >
                        <SelectTrigger id={`param-${param.name}`} size="xs" className="min-w-24 font-mono font-medium">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {param.choices.map((c) => (
                                <SelectItem key={String(c)} value={String(c)}>
                                    {String(c)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </span>
            </div>
        );
    }

    if (slider) {
        const shown = text ?? formatNumber(value as number, step);
        return (
            <div className="font-mono text-xs font-medium text-muted-foreground">
                <div className="flex items-baseline justify-between gap-3">
                    {label}
                    <span className="flex shrink-0 items-baseline gap-1 self-start text-brand-text tabular-nums">
                        {status}
                        {/* Still a field: the value reads as text until hovered or focused. */}
                        <input
                            id={`param-${param.name}`}
                            aria-label={`${param.name} value`}
                            disabled={disabled}
                            inputMode="decimal"
                            value={shown}
                            style={{ width: `${shown.length + 1}ch` }}
                            onChange={(e) => setText(e.target.value)}
                            onFocus={(e) => e.target.select()}
                            onBlur={commitText}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                if (e.key === "Escape") setText(null);
                            }}
                            className="h-[18px] bg-transparent text-right text-brand-text tabular-nums outline-none hover:bg-muted focus:bg-background focus:outline-1 focus:outline-brand disabled:opacity-50"
                        />
                        {param.unit && <span>{param.unit}</span>}
                    </span>
                </div>
                <Slider
                    aria-label={param.name}
                    disabled={disabled}
                    min={param.min!}
                    max={param.max!}
                    step={step}
                    value={value as number}
                    onValueChange={(v) => {
                        const r = roundTo(single(v), step);
                        setDraft(r);
                        onPreview(param.name, r);
                    }}
                    onValueCommitted={(v, { reason }) => {
                        const r = roundTo(single(v), step);
                        clearTimeout(keyTimer.current);
                        // Arrow keys: commit once the user pauses, not on every press. Drags and clicks commit right away.
                        if (reason === "keyboard") keyTimer.current = setTimeout(() => void commit(r), 600);
                        else void commit(r);
                    }}
                />
                <div className="flex items-center justify-between tabular-nums">
                    <span>{formatNumber(param.min!, step)}</span>
                    <span>{formatNumber(param.max!, step)}</span>
                </div>
            </div>
        );
    }

    return (
        <div>
            <div className="flex items-center justify-between gap-3">
                {label}
                <span className="flex items-center gap-1">
                    {status}
                    <InputGroup size="sm" className={cn("bg-background font-mono", numeric ? "w-[84px]" : "w-32")} data-disabled={disabled || undefined}>
                        <InputGroupInput
                            id={`param-${param.name}`}
                            aria-label={`${param.name} value`}
                            disabled={disabled}
                            inputMode={numeric ? "decimal" : "text"}
                            value={text ?? (numeric ? formatNumber(value as number, step) : String(value))}
                            onChange={(e) => setText(e.target.value)}
                            onFocus={(e) => e.target.select()}
                            onBlur={commitText}
                            onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                if (e.key === "Escape") setText(null);
                            }}
                            className="text-right tabular-nums"
                        />
                        {param.unit && (
                            <InputGroupAddon align="inline-end">
                                <InputGroupText>{param.unit}</InputGroupText>
                            </InputGroupAddon>
                        )}
                    </InputGroup>
                </span>
            </div>
        </div>
    );
}

/** A one-thumb slider's value (Base UI reports a number or an array). */
function single(v: number | readonly number[]): number {
    return typeof v === "number" ? v : v[0]!;
}

/** A step that suits both the range and the precision the defaults are written with. */
function stepFor(p: Param): number {
    if (p.min === null || p.max === null || p.max <= p.min) return 0.1;
    const coarse = 10 ** (Math.floor(Math.log10(p.max - p.min)) - 2);
    const decimals = Math.max(...[p.default, p.min, p.max].map((n) => (typeof n === "number" ? (String(n).split(".")[1]?.length ?? 0) : 0)));
    return Math.max(coarse, 10 ** -decimals);
}

function roundTo(n: number, step: number): number {
    const decimals = Math.max(0, -Math.floor(Math.log10(step)));
    return Number(n.toFixed(Math.min(decimals, 6)));
}

function formatNumber(n: number, step: number): string {
    const decimals = Math.min(4, Math.max(0, -Math.floor(Math.log10(step))));
    // Trim zeros after the decimal point only: 2.40 → 2.4, 20 stays 20.
    return decimals === 0
        ? String(n)
        : n
              .toFixed(decimals)
              .replace(/(\.\d*?)0+$/, "$1")
              .replace(/\.$/, "");
}

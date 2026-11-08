import { useRef, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@infill/ui/components/input-group";
import { cn } from "@/lib/utils";

/**
 * A compact numeric field for panels: an optional letter or glyph inside on the left (X, W, ⌀), the unit inside on the right.
 * Dragging the prefix sideways scrubs the value, like in Figma and Spline: `onPreview` while dragging, `onChange` on release.
 * Typed values commit on Enter or blur. shadcn's InputGroup at panel density (`size="sm"`).
 */
export function NumberField({
    value,
    onChange,
    onPreview,
    prefix,
    unit,
    step = 0.1,
    min,
    max,
    readOnly = false,
    disabled = false,
    id,
    className,
    "aria-label": ariaLabel,
}: {
    value: number;
    onChange?: (value: number) => void;
    /** While scrubbing; null when the drag ends. */
    onPreview?: (value: number | null) => void;
    prefix?: string;
    unit?: string | null;
    step?: number;
    min?: number | null;
    max?: number | null;
    readOnly?: boolean;
    disabled?: boolean;
    id?: string;
    className?: string;
    "aria-label"?: string;
}) {
    const [text, setText] = useState<string | null>(null);
    const scrub = useRef<{ x: number; start: number; value: number } | null>(null);
    const editable = !readOnly && !disabled && Boolean(onChange);
    const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    const snap = (n: number) => Number((Math.round(n / step) * step).toFixed(6));

    const commitText = () => {
        if (text === null) return;
        const n = Number(text.replace(",", "."));
        setText(null);
        if (Number.isFinite(n) && n !== value) onChange?.(clamp(n));
    };

    return (
        <InputGroup
            size="sm"
            data-disabled={disabled || undefined}
            className={cn("bg-background font-mono font-medium dark:bg-input/30", readOnly && "bg-muted/50 dark:bg-muted/40", className)}
        >
            {prefix && (
                <InputGroupAddon
                    className={cn("pr-0 pl-2", editable && "cursor-ew-resize touch-none")}
                    onPointerDown={(e) => {
                        if (!editable) return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        scrub.current = { x: e.clientX, start: value, value };
                    }}
                    onPointerMove={(e) => {
                        const s = scrub.current;
                        if (!s) return;
                        s.value = clamp(snap(s.start + (e.clientX - s.x) * step));
                        onPreview?.(s.value);
                    }}
                    onPointerUp={() => {
                        const s = scrub.current;
                        scrub.current = null;
                        if (!s) return;
                        onPreview?.(null);
                        if (s.value !== value) onChange?.(s.value);
                    }}
                >
                    <InputGroupText>{prefix}</InputGroupText>
                </InputGroupAddon>
            )}
            <InputGroupInput
                id={id}
                aria-label={ariaLabel}
                inputMode="decimal"
                readOnly={readOnly}
                disabled={disabled}
                value={text ?? format(value, step)}
                onChange={(e) => setText(e.target.value)}
                onBlur={commitText}
                onKeyDown={(e) => {
                    if (e.key === "Enter") commitText();
                    if (e.key === "Escape") setText(null);
                }}
                className="tabular-nums"
            />
            {unit && (
                <InputGroupAddon align="inline-end" className="pr-2 pl-0">
                    <InputGroupText>{unit}</InputGroupText>
                </InputGroupAddon>
            )}
        </InputGroup>
    );
}

function format(n: number, step: number): string {
    const decimals = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)));
    return String(Number(n.toFixed(decimals)));
}

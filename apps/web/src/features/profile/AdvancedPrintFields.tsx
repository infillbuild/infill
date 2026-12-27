import { useId, useRef, useState } from "react";
import { useController, useWatch, type Control } from "react-hook-form";
import { ChevronRight } from "lucide-react";
import { describeOverrides, hasInfillPattern, INFILL_PATTERNS, PRESET_VALUES, type PrintOverrides, type PrintQuality } from "@infill/schemas";
import { Button } from "@infill/ui/components/button";
import { Field, FieldError, FieldLabel } from "@infill/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@infill/ui/components/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { cn } from "@/lib/utils";
import type { PrintFormValues } from "./print-form";

const WALL_TYPES = [
    { value: "classic", label: "Classic" },
    { value: "arachne", label: "Arachne" },
];
const PATTERNS = INFILL_PATTERNS.map((p) => ({ value: p.id, label: p.name }));
const BRIMS = [
    { value: "always", label: "Always" },
    { value: "never", label: "Never" },
];
const labelOf = (options: { value: string; label: string }[], value: string) => options.find((o) => o.value === value)!.label;

/**
 * Walls, infill and brim, folded away: the preset is right for most parts. The header then names what is set, so what an
 * agent added shows without opening it.
 */
export function AdvancedPrintFields({
    control,
    quality,
    set,
    invalid,
    onReset,
}: {
    control: Control<PrintFormValues>;
    quality: PrintQuality;
    /** What is set on top of the preset now. */
    set: PrintOverrides;
    /** A value here can't be saved. */
    invalid: boolean;
    onReset: () => void;
}) {
    const id = useId();
    const fields = useRef<HTMLDivElement>(null);
    const [expanded, setExpanded] = useState(false);
    const infill = useWatch({ control, name: "infill" });
    // A field that keeps the dialog from saving has to be in sight.
    const open = expanded || invalid;
    const preset = PRESET_VALUES[quality];
    const described = describeOverrides(set);

    return (
        <div className="border-t pt-3">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setExpanded(!open)}
                className="flex w-full items-start gap-1.5 rounded-sm text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <ChevronRight className={cn("mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
                <span className="font-medium text-foreground">Advanced</span>
                {!open && (
                    <span className={cn("ml-auto min-w-0 text-right", described.length > 0 && "font-mono text-[11px] font-medium text-foreground")}>
                        {described.join(" · ") || "Walls, infill and brim"}
                    </span>
                )}
            </button>
            <div id={id} ref={fields} hidden={!open} className="mt-3">
                <div className="grid grid-cols-2 gap-3">
                    <NumberInput control={control} name="walls" label="Wall loops" preset={preset.walls} min={1} max={20} />
                    <Choice control={control} name="wallType" label="Wall generator" preset={labelOf(WALL_TYPES, preset.wallType)} options={WALL_TYPES} />
                    <NumberInput control={control} name="infill" label="Infill density" preset={preset.infill} min={0} max={100} unit="%" />
                    <Choice
                        control={control}
                        name="infillPattern"
                        label="Infill pattern"
                        preset={labelOf(PATTERNS, preset.infillPattern)}
                        options={PATTERNS}
                        instead={hasInfillPattern(infill ?? undefined) ? undefined : infill === 0 ? "No infill" : "Solid"}
                    />
                    <Choice control={control} name="brim" label="Brim" preset="Auto" options={BRIMS} />
                </div>
                {described.length > 0 && (
                    <Button
                        variant="outline"
                        size="xs"
                        className="mt-3"
                        onClick={() => {
                            onReset();
                            // This button goes away: the keyboard goes on from the first field.
                            fields.current?.querySelector("input")?.focus();
                        }}
                    >
                        Reset to preset
                    </Button>
                )}
            </div>
        </div>
    );
}

/** A whole number, or empty for the preset's, which shows as the placeholder. */
function NumberInput({
    control,
    name,
    label,
    preset,
    min,
    max,
    unit,
}: {
    control: Control<PrintFormValues>;
    name: "walls" | "infill";
    label: string;
    preset: number;
    min: number;
    max: number;
    unit?: string;
}) {
    const id = useId();
    const {
        field: { ref, ...field },
        fieldState,
    } = useController({ control, name });
    return (
        <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={id} className="text-foreground">
                {label}
            </FieldLabel>
            <InputGroup>
                <InputGroupInput
                    id={id}
                    ref={ref}
                    name={field.name}
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    step={1}
                    placeholder={`Preset (${preset}${unit ?? ""})`}
                    value={field.value ?? ""}
                    onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                    onBlur={field.onBlur}
                    aria-invalid={fieldState.invalid}
                    className="text-foreground"
                />
                {unit && field.value !== null && (
                    <InputGroupAddon align="inline-end">
                        <InputGroupText>{unit}</InputGroupText>
                    </InputGroupAddon>
                )}
            </InputGroup>
            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
    );
}

/** One of a few, or the preset's. */
function Choice({
    control,
    name,
    label,
    preset,
    options,
    instead,
}: {
    control: Control<PrintFormValues>;
    name: "wallType" | "infillPattern" | "brim";
    label: string;
    /** What the preset has, in words. */
    preset: string;
    options: { value: string; label: string }[];
    /** Why there is nothing to pick now; the field is off. */
    instead?: string;
}) {
    const id = useId();
    const { field } = useController({ control, name });
    const items = [{ value: "preset", label: `Preset (${preset})` }, ...options];
    const value = instead === undefined ? (field.value ?? "preset") : "off";
    return (
        <Field data-disabled={instead !== undefined}>
            <FieldLabel htmlFor={id} className="text-foreground">
                {label}
            </FieldLabel>
            <Select
                name={field.name}
                items={instead === undefined ? items : [{ value: "off", label: instead }]}
                value={value}
                onValueChange={(v) => field.onChange(v === "preset" ? null : v)}
                disabled={instead !== undefined}
            >
                <SelectTrigger id={id} className={cn("w-full", value !== "preset" && "text-foreground")} onBlur={field.onBlur}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {items.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                            {o.label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </Field>
    );
}

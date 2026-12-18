import { useState, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useSuspenseQuery, type UseMutationResult } from "@tanstack/react-query";
import { fitsBuildVolume, printedParts, type PartSummary, type PrinterProfile, type ProfileReply, type ProjectDetail } from "@infill/schemas";
import { AlertTriangle, Printer } from "lucide-react";
import { z } from "zod";
import { useSetProjectProfile } from "@/api/projects";
import { profileQuery, useSetDefaultProfile } from "@/api/profile";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@infill/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { cn, mm } from "@/lib/utils";

const schema = z.object({
    printerId: z.string().min(1, "Pick a printer"),
    materialId: z.string().min(1, "Pick a material"),
});
type Values = z.infer<typeof schema>;

/** The printer and material a project builds for, in the editor's inspector. Switching rebuilds the project. */
export function ProjectPrinterPicker({ project }: { project: ProjectDetail }) {
    const setProfile = useSetProjectProfile(project.id);
    return (
        <PrinterPicker
            variant="inline"
            title="Printer and material"
            current={project.profile}
            parts={project.versions[0]?.parts}
            save={setProfile}
            confirmLabel="Switch and rebuild"
            description={(changed) =>
                changed ? (
                    <>
                        “{project.name}” is rebuilt now as a new version: clearances, printability checks and the plate layout follow the printer and material.
                        The agent is told about the change.
                    </>
                ) : (
                    "Clearances, printability checks and the plate layout follow the printer and material. Pick another one to switch; the project is then rebuilt."
                )
            }
        />
    );
}

/** The printer and material new projects start with: a card on the projects page. */
export function DefaultPrinterPicker() {
    const { data } = useSuspenseQuery(profileQuery);
    const setDefault = useSetDefaultProfile();
    return (
        <PrinterPicker
            variant="card"
            title="Printer for new projects"
            current={data.profile}
            save={setDefault}
            confirmLabel="Save"
            description={() => "New projects start with this printer and material. Each project keeps its own, which you change in its inspector."}
        />
    );
}

type PickerProps = {
    variant: "card" | "inline";
    title: string;
    current: PrinterProfile;
    /** The project's parts as last built: the dialog names those too big for the printer picked. */
    parts?: PartSummary[];
    save: UseMutationResult<ProfileReply, Error, Values>;
    confirmLabel: string;
    /** Under the fields, for a pick that differs from `current` or not. */
    description: (changed: boolean) => ReactNode;
};

/**
 * A printer and material, and a dialog to pick others: a card on the projects page (the default for new projects), a
 * few lines in the editor's inspector (the project's own).
 */
function PrinterPicker({ variant, title, current, parts, save, confirmLabel, description }: PickerProps) {
    const { data } = useSuspenseQuery(profileQuery);
    const [open, setOpen] = useState(false);
    const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { printerId: current.printer.id, materialId: current.material.id } });
    const [printerId, materialId] = useWatch({ control: form.control, name: ["printerId", "materialId"] });
    const changed = printerId !== current.printer.id || materialId !== current.material.id;
    const picked = data.printers.find((p) => p.id === printerId) ?? null;
    const tooBig = picked && printerId !== current.printer.id ? printedParts(parts ?? []).filter((p) => !fitsBuildVolume(p.printSize, picked.buildVolume)) : [];

    const start = () => {
        save.reset();
        form.reset({ printerId: current.printer.id, materialId: current.material.id });
        setOpen(true);
    };
    const submit = form.handleSubmit((values) => {
        if (!changed) return setOpen(false);
        save.mutate(values, { onSuccess: () => setOpen(false) });
    });

    const summary = (
        <div className="min-w-0 flex-1 text-xs">
            <p className="truncate font-medium">
                {current.printer.name} · {current.material.name}
            </p>
            <p className="font-mono text-[11px] font-medium text-muted-foreground">
                {current.nozzle} mm nozzle · {current.layerHeight} mm layers
            </p>
        </div>
    );
    return (
        <div className={cn(variant === "card" && "rounded-lg border bg-background p-3")}>
            {variant === "card" && (
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                    <Printer className="size-3.5 text-muted-foreground" /> {title}
                </div>
            )}
            <div className="flex items-center gap-2">
                {summary}
                <Button variant="outline" size="sm" onClick={start}>
                    Change
                </Button>
            </div>
            <ConfirmDialog
                open={open}
                title={title}
                confirmLabel={confirmLabel}
                confirmDisabled={!changed}
                busy={save.isPending}
                error={save.error?.message ?? null}
                form="printer-form"
                onCancel={() => setOpen(false)}
            >
                <form id="printer-form" onSubmit={(e) => void submit(e)}>
                    <FieldGroup className="gap-4">
                        <Controller
                            control={form.control}
                            name="printerId"
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="printer-select" className="text-foreground">
                                        Printer
                                    </FieldLabel>
                                    <Select
                                        name={field.name}
                                        items={data.printers.map((p) => ({ value: p.id, label: p.name }))}
                                        value={field.value}
                                        onValueChange={(v) => field.onChange(v)}
                                    >
                                        <SelectTrigger id="printer-select" className="w-full" aria-invalid={fieldState.invalid} onBlur={field.onBlur}>
                                            <SelectValue placeholder="Pick a printer" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {data.printers.map((p) => (
                                                <SelectItem key={p.id} value={p.id}>
                                                    {p.name}
                                                    <span className="text-muted-foreground">{p.buildVolume.slice(0, 2).join(" × ")} mm</span>
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        <Controller
                            control={form.control}
                            name="materialId"
                            render={({ field, fieldState }) => (
                                <Field data-invalid={fieldState.invalid}>
                                    <FieldLabel htmlFor="material-select" className="text-foreground">
                                        Material
                                    </FieldLabel>
                                    <Select
                                        name={field.name}
                                        items={data.materials.map((m) => ({ value: m.id, label: m.name }))}
                                        value={field.value}
                                        onValueChange={(v) => field.onChange(v)}
                                    >
                                        <SelectTrigger id="material-select" className="w-full" aria-invalid={fieldState.invalid} onBlur={field.onBlur}>
                                            <SelectValue placeholder="Pick a material" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {data.materials.map((m) => (
                                                <SelectItem key={m.id} value={m.id}>
                                                    {m.name}
                                                    <span className="text-muted-foreground">sliding fit {m.clearances.sliding} mm</span>
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                                </Field>
                            )}
                        />
                        {picked && tooBig.length > 0 && (
                            <Alert variant="warning" className="px-3 py-2 text-xs">
                                <AlertTriangle />
                                <AlertTitle>
                                    {tooBig.length === 1 ? `${tooBig[0]!.name} doesn't fit` : `${tooBig.length} parts don't fit`} the {picked.name}
                                </AlertTitle>
                                <AlertDescription className="text-xs">
                                    {tooBig.map((p) => `${p.name}: ${p.printSize.map(mm).join(" × ")} mm as printed`).join("; ")}, on a{" "}
                                    {picked.buildVolume.map(mm).join(" × ")} mm build volume. {tooBig.length === 1 ? "It's" : "They're"} left off the plates, so
                                    Bambu Studio and the 3MF and STL won't include {tooBig.length === 1 ? "it" : "them"} until the model changes.
                                </AlertDescription>
                            </Alert>
                        )}
                        <FieldDescription>{description(changed)}</FieldDescription>
                    </FieldGroup>
                </form>
            </ConfirmDialog>
        </div>
    );
}

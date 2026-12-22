import { Fragment, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useSuspenseQuery, type UseMutationResult } from "@tanstack/react-query";
import {
    describeOverrides,
    describePrintSettings,
    describeProcess,
    fitsBuildVolume,
    makeProfile,
    PRINT_QUALITIES,
    printedParts,
    PrintSettingsSchema,
    profileKey,
    type PartSummary,
    type PrinterProfile,
    type PrintQuality,
    type PrintSettings,
    type ProjectDetail,
    type VersionSummary,
} from "@infill/schemas";
import { AlertTriangle, Printer } from "lucide-react";
import { z } from "zod";
import { canEdit, useSetProjectProfile } from "@/api/projects";
import { profileQuery, useSetDefaultProfile } from "@/api/profile";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Segmented } from "@/components/segmented";
import { Alert, AlertDescription, AlertTitle } from "@infill/ui/components/alert";
import { Button } from "@infill/ui/components/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@infill/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infill/ui/components/select";
import { cn, mm } from "@/lib/utils";

const schema = z.object({
    printerId: z.string().min(1, "Pick a printer"),
    materialId: z.string().min(1, "Pick a material"),
    print: PrintSettingsSchema,
});
type Values = z.infer<typeof schema>;

/**
 * What the version on screen prints on and how, above the buttons that export it, and the dialog to change it for the
 * project. Saving there rebuilds the project.
 */
export function ProjectPrinter({ project, version }: { project: ProjectDetail; version: VersionSummary }) {
    const setProfile = useSetProjectProfile(project.id);
    // Exports take the settings of the version they export, which the project may have moved on from.
    const moved = version.profileKey !== profileKey(project.profile);
    const now = `${printerLabel(project.profile)} · ${describePrintSettings(project.profile.print)}`;
    return (
        <div className="mb-3 grid gap-1.5">
            <div className="flex items-start gap-2 text-xs">
                <div className="min-w-0 flex-1">
                    <p className="font-medium">
                        {printerLabel(version.profile)} · {qualityName(version.profile.print.quality)}
                    </p>
                    <p className="font-mono text-[11px] font-medium text-muted-foreground">
                        {/* The line breaks between settings, not inside "3 walls". */}
                        {describeProcess(version.profile)
                            .split(", ")
                            .map((setting, i) => (
                                <Fragment key={setting}>
                                    {i > 0 && ", "}
                                    <span className="whitespace-nowrap">{setting}</span>
                                </Fragment>
                            ))}
                    </p>
                </div>
                {canEdit(project) && version.seq === project.latestVersion && (
                    <PrinterDialog
                        title="Print settings"
                        current={project.profile}
                        parts={version.parts}
                        withQuality
                        save={setProfile}
                        confirmLabel="Save and rebuild"
                        description={(changed) =>
                            changed
                                ? "The project is rebuilt now as a new version."
                                : "Clearances, printability checks, the plates and the Bambu Studio file follow these settings."
                        }
                    />
                )}
            </div>
            {moved && (
                <p className="text-xs text-warning">
                    {project.build.state === "building" ? `Rebuilding for ${now}.` : `The project is now set to ${now}. v${version.seq} was built before that.`}
                </p>
            )}
        </div>
    );
}

/** The printer and material new projects start with: a card on the projects page. */
export function DefaultPrinterPicker() {
    const { data } = useSuspenseQuery(profileQuery);
    const setDefault = useSetDefaultProfile();
    return (
        <div className="rounded-lg border bg-background p-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                <Printer className="size-3.5 text-muted-foreground" /> Printer for new projects
            </div>
            <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 text-xs">
                    <p className="truncate font-medium">{printerLabel(data.profile)}</p>
                    <p className="font-mono text-[11px] font-medium text-muted-foreground">{data.profile.nozzle} mm nozzle</p>
                </div>
                <PrinterDialog
                    title="Printer for new projects"
                    current={data.profile}
                    save={setDefault}
                    confirmLabel="Save"
                    description={() =>
                        "New projects start with this printer and material. Each project keeps its own, which you change above its export buttons."
                    }
                />
            </div>
        </div>
    );
}

function printerLabel(p: PrinterProfile): string {
    return `${p.printer.name} · ${p.material.name}`;
}

function qualityName(quality: PrintQuality): string {
    return PRINT_QUALITIES.find((q) => q.id === quality)!.name;
}

type DialogProps = {
    title: string;
    current: PrinterProfile;
    /** The project's parts as last built: the dialog names those too big for the printer picked. */
    parts?: PartSummary[];
    /** Ask for the print quality too: a project has one, the default for new projects doesn't. */
    withQuality?: boolean;
    save: Pick<UseMutationResult, "reset" | "isPending" | "error"> & { mutate: (values: Values, options: { onSuccess: () => void }) => void };
    confirmLabel: string;
    /** Under the fields, for a pick that differs from `current` or not. */
    description: (changed: boolean) => ReactNode;
};

/** The Change button and its dialog: a printer and material, and for a project how it prints. */
function PrinterDialog({ title, current, parts, withQuality = false, save, confirmLabel, description }: DialogProps) {
    const { data } = useSuspenseQuery(profileQuery);
    const [open, setOpen] = useState(false);
    const saved: Values = { printerId: current.printer.id, materialId: current.material.id, print: current.print };
    const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: saved });
    const [printerId, materialId, print] = useWatch({ control: form.control, name: ["printerId", "materialId", "print"] });
    const changed = profileKey(makeProfile(printerId, materialId, print)) !== profileKey(current);
    const picked = data.printers.find((p) => p.id === printerId) ?? null;
    const tooBig = picked && printerId !== current.printer.id ? printedParts(parts ?? []).filter((p) => !fitsBuildVolume(p.printSize, picked.buildVolume)) : [];

    const start = () => {
        save.reset();
        form.reset(saved);
        setOpen(true);
    };
    const submit = form.handleSubmit((values) => {
        if (!changed) return setOpen(false);
        save.mutate(values, { onSuccess: () => setOpen(false) });
    });

    return (
        <>
            <Button variant="outline" size="sm" onClick={start}>
                Change
            </Button>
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
                        <div className={cn("grid gap-4", withQuality && "gap-3 sm:grid-cols-2")}>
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
                        </div>
                        {withQuality && (
                            <Controller
                                control={form.control}
                                name="print"
                                render={({ field }) => (
                                    <QualityField printerId={printerId} materialId={materialId} value={field.value} onChange={field.onChange} />
                                )}
                            />
                        )}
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
        </>
    );
}

/** The print quality, the printer's preset it stands for, and what the design sets besides (its agent does that). */
function QualityField({
    printerId,
    materialId,
    value,
    onChange,
}: {
    printerId: string;
    materialId: string;
    value: PrintSettings;
    onChange: (print: PrintSettings) => void;
}) {
    const { quality, ...overrides } = value;
    const set = describeOverrides(overrides);
    return (
        <>
            <Field>
                <FieldTitle className="text-foreground">Quality</FieldTitle>
                <Segmented
                    aria-label="Quality"
                    className="w-full *:flex-1"
                    value={quality}
                    onValueChange={(q) => onChange({ ...value, quality: q })}
                    options={PRINT_QUALITIES.map((q) => ({ value: q.id, label: q.name }))}
                />
                <div className="text-xs">
                    <p className="font-mono text-[11px] font-medium text-foreground">{describeProcess(makeProfile(printerId, materialId, { quality }))}</p>
                    <p>{PRINT_QUALITIES.find((q) => q.id === quality)!.description}</p>
                </div>
            </Field>
            {set.length > 0 && (
                <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                        <p className="font-medium text-foreground">Also set for this design</p>
                        <p className="font-mono text-[11px] font-medium">{set.join(" · ")}</p>
                    </div>
                    <Button variant="outline" size="xs" onClick={() => onChange({ quality })}>
                        Remove
                    </Button>
                </div>
            )}
        </>
    );
}

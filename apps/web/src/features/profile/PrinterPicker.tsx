import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { z } from "zod";
import { projectListQuery } from "@/api/projects";
import { profileQuery, useSetProfile } from "@/api/profile";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useLive } from "@/stores/live";

const schema = z.object({
    printerId: z.string().min(1, "Pick a printer"),
    materialId: z.string().min(1, "Pick a material"),
});
type Values = z.infer<typeof schema>;

/**
 * The active printer and material: switching rebuilds the open project (its clearances, checks and plates follow), so
 * it goes through a confirmation. A card on the projects page, a few lines in the editor's inspector.
 */
export function PrinterPicker({ variant }: { variant: "card" | "inline" }) {
    const { data } = useSuspenseQuery(profileQuery);
    const { data: projects } = useQuery(projectListQuery);
    const viewing = useLive((s) => s.viewing);
    const openProject = projects?.find((p) => p.id === viewing) ?? null;
    const current = data.profile;
    const setProfile = useSetProfile();
    const [open, setOpen] = useState(false);
    const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { printerId: current.printer.id, materialId: current.material.id } });
    const [printerId, materialId] = useWatch({ control: form.control, name: ["printerId", "materialId"] });
    const changed = printerId !== current.printer.id || materialId !== current.material.id;

    const start = () => {
        setProfile.reset();
        form.reset({ printerId: current.printer.id, materialId: current.material.id });
        setOpen(true);
    };
    const submit = form.handleSubmit((values) => {
        if (!changed) return setOpen(false);
        setProfile.mutate({ ...values, projectId: openProject?.id }, { onSuccess: () => setOpen(false) });
    });

    const summary = (
        <div className="min-w-0 flex-1 text-xs">
            <p className="truncate">
                {current.printer.name} · {current.material.name}
            </p>
            <p className="text-muted-foreground">
                {current.nozzle} mm nozzle · {current.layerHeight} mm layers
            </p>
        </div>
    );
    return (
        <div className={cn(variant === "card" && "rounded-lg border bg-background p-3")}>
            {variant === "card" && (
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                    <Printer className="size-3.5 text-muted-foreground" /> Printer
                </div>
            )}
            <div className="flex items-center gap-2">
                {summary}
                <Button variant="outline" size="xs" onClick={start}>
                    Change
                </Button>
            </div>
            <ConfirmDialog
                open={open}
                title="Printer and material"
                confirmLabel={openProject ? "Switch and rebuild" : "Switch"}
                confirmDisabled={!changed}
                busy={setProfile.isPending}
                error={setProfile.error?.message ?? null}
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
                        <FieldDescription>
                            {changed ? (
                                <>
                                    {openProject ? (
                                        <>“{openProject.name}” is rebuilt now as a new version, and other projects on their next build: </>
                                    ) : (
                                        "Projects use it from their next build: "
                                    )}
                                    clearances, printability checks and the plate layout follow the printer and material. The agent is told about the change.
                                </>
                            ) : (
                                "Clearances, printability checks and the plate layout follow the printer and material. Pick another one to switch; the open project is then rebuilt."
                            )}
                        </FieldDescription>
                    </FieldGroup>
                </form>
            </ConfirmDialog>
        </div>
    );
}

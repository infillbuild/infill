import { PrintSettingsSchema, type PrintOverrides, type PrintSettings } from "@infill/schemas";
import { z } from "zod";

const settings = PrintSettingsSchema.shape;
const orPreset = (field: z.ZodType, message: string) =>
    z
        .number()
        .nullable()
        .refine((n) => n === null || field.safeParse(n).success, message);

/** Each value a design may set on top of its quality's preset; null leaves it to the preset. */
const advanced = {
    walls: orPreset(settings.walls, "A whole number from 1 to 20"),
    wallType: settings.wallType.unwrap().nullable(),
    infill: orPreset(settings.infill, "A whole number from 0 to 100"),
    infillPattern: settings.infillPattern.unwrap().nullable(),
    brim: z.enum(["always", "never"]).nullable(),
};
const advancedSchema = z.object(advanced);
export type AdvancedValues = z.infer<typeof advancedSchema>;

/** The form of the dialog for a project's printer and print settings. */
export const printFormSchema = z.object({
    printerId: z.string().min(1, "Pick a printer"),
    materialId: z.string().min(1, "Pick a material"),
    quality: settings.quality,
    ...advanced,
});
export type PrintFormValues = z.infer<typeof printFormSchema>;

export function toAdvanced({ walls, wallType, infill, infillPattern, brim }: PrintSettings): AdvancedValues {
    return {
        walls: walls ?? null,
        wallType: wallType ?? null,
        infill: infill ?? null,
        infillPattern: infillPattern ?? null,
        brim: brim === undefined ? null : brim ? "always" : "never",
    };
}

export function toOverrides({ walls, wallType, infill, infillPattern, brim }: AdvancedValues): PrintOverrides {
    return {
        walls: walls ?? undefined,
        wallType: wallType ?? undefined,
        infill: infill ?? undefined,
        infillPattern: infillPattern ?? undefined,
        brim: brim === null ? undefined : brim === "always",
    };
}

import { z } from "zod";

export const measurements = {
    width: { label: "Width (X)", unit: "mm" },
    depth: { label: "Depth (Y)", unit: "mm" },
    height: { label: "Height (Z)", unit: "mm" },
    wall: { label: "Thinnest sampled wall", unit: "mm" },
    copies: { label: "Assembly copies", unit: "" },
    plates: { label: "Print plates", unit: "" },
} as const;

export const rules = {
    supports: "No supports, even optional",
    fits: "Fits build volume",
    joints: "All joints pass",
} as const;

const name = z.string().trim().min(1).max(200);
const target = z.number().nonnegative();
const comparison = z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("lte"), value: target }),
    z.strictObject({ op: z.literal("gte"), value: target }),
    z.strictObject({ op: z.literal("eq"), value: target, tolerance: target }),
]);

// New evaluators (e.g. a project test path + function, or two entity descriptors)
// get their own validated payload. Never execute a string from a requirement title.
export const CheckSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("manual") }),
    z.strictObject({ kind: z.literal("python") }),
    z.strictObject({ kind: z.literal("measure"), metric: z.enum(["width", "depth", "height", "wall", "copies"]), part: name.optional(), target: comparison }),
    z.strictObject({ kind: z.literal("plates"), target: comparison }),
    z.strictObject({ kind: z.literal("rule"), rule: z.enum(["fits", "supports"]), part: name.optional() }),
    z.strictObject({ kind: z.literal("joints") }),
]);
export type RequirementCheck = z.infer<typeof CheckSchema>;
export const RequirementInputSchema = z.strictObject({
    title: z
        .string()
        .regex(/^[^\r\n]+$/, "Use a single line for the title.")
        .trim()
        .min(1)
        .max(200),
    check: CheckSchema,
});
export type RequirementInput = z.infer<typeof RequirementInputSchema>;
const id = z.string().min(1).max(64);
const seq = z.number().int().positive();
const revision = z.number().int().nonnegative();
const decision = z.enum(["pass", "fail"]);
export const CheckResultSchema = z.object({
    status: z.enum(["pass", "fail", "manual", "inconclusive", "pending", "stale", "error"]),
    actual: z.number().optional(),
    detail: z.string().optional(),
    regressionFrom: seq.optional(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;
export const RequirementSchema = z.object({
    ...RequirementInputSchema.shape,
    id,
    discoveryError: z.literal(true).optional(),
    confirmed: z.boolean(),
    fingerprint: z.string().optional(),
    source: z.object({ file: z.string(), line: z.number().int().positive(), expression: z.string().optional() }).optional(),
    previousTarget: z.string().optional(),
    approval: z.enum(["changed", "removed", "unverified"]).optional(),
    execution: CheckResultSchema.optional(),
});
export type Requirement = z.infer<typeof RequirementSchema>;
export const RequirementActionSchema = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("save"), id: id.optional(), item: RequirementInputSchema }),
    z.strictObject({ action: z.literal("confirm"), id }),
    z.strictObject({ action: z.literal("remove"), id }),
    z.strictObject({ action: z.literal("review"), id, seq, verdict: decision.nullable() }),
]);
export type RequirementAction = z.infer<typeof RequirementActionSchema>;
export const RequirementEditSchema = z.object({ revision, version: seq.nullable(), change: RequirementActionSchema });
export const RequirementReportSchema = z.object({
    revision,
    seq: seq.nullable(),
    items: z.array(RequirementSchema.extend({ result: CheckResultSchema })),
});
export type RequirementReport = z.infer<typeof RequirementReportSchema>;

export function checkLabel(check: RequirementCheck): string {
    const scope = "part" in check && check.part ? check.part + " · " : "";
    switch (check.kind) {
        case "python":
            return "Custom check";
        case "manual":
            return "Manual review";
        case "joints":
            return rules.joints;
        case "rule":
            return scope + rules[check.rule];
        case "measure":
        case "plates": {
            const metric = check.kind === "plates" ? "plates" : check.metric;
            const { label, unit } = measurements[metric];
            const t = check.target;
            const limit = t.op === "eq" ? t.value + " ± " + t.tolerance : (t.op === "lte" ? "≤ " : "≥ ") + t.value;
            return scope + label + " " + limit + (unit ? " " + unit : "");
        }
    }
}

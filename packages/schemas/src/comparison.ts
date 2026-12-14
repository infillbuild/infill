import { z } from "zod";
import { CheckResultSchema } from "./requirements.ts";

const value = z.union([z.string(), z.boolean(), z.number(), z.null()]);
const change = z.object({ part: z.string().optional(), name: z.string(), before: value, after: value, unit: z.string().optional() });
export type ValueChange = z.infer<typeof change>;
const side = z.object({ part: z.string().optional(), target: z.string(), result: CheckResultSchema });
const check = z.object({
    id: z.string(),
    title: z.string(),
    kind: z.enum(["regression", "recovered", "changed", "added", "removed", "unverified", "result"]),
    /** Passed before and fails or errors now, even when the definition also changed. */
    regressed: z.boolean(),
    before: side.optional(),
    after: side.optional(),
});
const vector = z.tuple([z.number(), z.number(), z.number()]);
const pose = z.object({ name: z.string(), position: vector, rotation: vector });
const part = z.object({
    name: z.string(),
    previousName: z.string().optional(),
    kind: z.enum(["added", "removed", "modified", "likely rename"]),
    geometry: z.enum(["same", "changed", "mesh differs"]).optional(),
    moved: z.boolean(),
    rotated: z.boolean(),
    placements: z.array(z.object({ before: pose.optional(), after: pose.optional() })).optional(),
    changes: z.array(change),
});
export const ComparisonSchema = z.object({
    from: z.number(),
    to: z.number(),
    parts: z.array(part),
    parameters: z.array(change),
    printing: z.array(change),
    checks: z.array(check),
    notes: z.array(z.string()),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

export function describeChange(c: ValueChange) {
    const format = (v: ValueChange["before"]) => (v === null ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
    return format(c.before) + " → " + format(c.after) + (c.unit ? " " + c.unit : "");
}
export function partChanges(p: Comparison["parts"][number]) {
    const labels: string[] = [];
    if (p.previousName) labels.push("Likely renamed from " + p.previousName);
    if (p.geometry === "changed") labels.push("Shape changed");
    if (p.geometry === "mesh differs") labels.push("Mesh differs");
    if (p.moved) labels.push("Moved");
    if (p.rotated) labels.push("Rotated");
    return labels.length ? labels.join(" · ") : p.kind[0]!.toUpperCase() + p.kind.slice(1);
}
export function checkChanges(c: Comparison["checks"][number]) {
    const status = (s: typeof c.before) => {
        if (!s) return "—";
        const label = { pass: "Passed", fail: "Failed", inconclusive: "Inconclusive", pending: "Pending", error: "Error" }[s.result.status];
        return s.result.actual === undefined ? label : label + " (" + s.result.actual + (s.target.endsWith(" mm") ? " mm" : "") + ")";
    };
    const target = c.before && c.after && c.before.target !== c.after.target ? c.before.target + " → " + c.after.target : (c.after?.target ?? c.before?.target);
    const label = {
        changed: "Definition changed",
        result: "Result changed",
        regression: "Regression",
        recovered: "Recovered",
        added: "Added",
        removed: "Removed",
        unverified: "Unverified",
    }[c.kind];
    return {
        label: c.regressed && c.kind !== "regression" ? label + " · Regression" : label,
        result: c.before && c.after ? status(c.before) + " → " + status(c.after) : status(c.after ?? c.before),
        target,
    };
}

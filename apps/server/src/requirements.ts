import { evaluateBuiltin, type CheckEvidence } from "@infill/schemas/checks";
import { isDeepStrictEqual } from "node:util";
import { checkLabel, type Requirement, type RequirementReport, type CheckResult } from "@infill/schemas";

export type Spec = {
    revision: number;
    items: Requirement[];
    reviews: Record<string, { seq: number; verdict: "pass" | "fail" }>;
};
// Assemble a version report separately from executing any checks. Future worker
// checks should read stored evidence by check ID here, never run code on a GET.
export function assess(spec: Spec, seq: number | null, v?: CheckEvidence, previous?: RequirementReport): RequirementReport {
    const items = spec.items.map((item) => {
        let result: CheckResult = { status: "pending" };
        if (v) {
            const review = spec.reviews[item.id];
            if (item.check.kind === "manual" && review) {
                result = review.seq === seq ? { status: review.verdict } : { status: "stale", detail: "Last reviewed on v" + review.seq };
            } else {
                result = evaluateBuiltin(item.check, v);
            }
            const prior = previous?.items.find((p) => p.id === item.id && isDeepStrictEqual(p.check, item.check));
            if (result.status === "fail" && prior && previous?.seq) {
                if (previous.seq === seq && prior.result.regressionFrom) result.regressionFrom = prior.result.regressionFrom;
                else if (previous.seq !== seq && prior.result.status === "pass") result.regressionFrom = previous.seq;
            }
        }
        return { ...item, result };
    });
    return { revision: spec.revision, seq, items };
}

export function formatRequirements(report: RequirementReport, compact = false) {
    const { items, seq } = report;
    if (!items.length) return "No project requirements.";
    const passed = items.filter((i) => i.result.status === "pass").length;
    const lines = ["Requirements (" + (seq ? "v" + seq : "awaiting build") + ") · " + passed + "/" + items.length + " passed"];
    for (const i of items) {
        const r = i.result;
        if (compact && r.status === "pass") continue;
        lines.push(
            [
                r.status.toUpperCase(),
                r.regressionFrom ? "regression from v" + r.regressionFrom : "",
                i.confirmed ? "" : "[proposed]",
                i.title,
                "·",
                checkLabel(i.check),
                r.actual != null ? "· actual " + r.actual : "",
                r.detail,
            ]
                .filter(Boolean)
                .join(" "),
        );
    }
    return lines.join("\n");
}

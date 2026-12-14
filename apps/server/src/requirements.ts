import { createHash } from "node:crypto";
import { evaluateBuiltin, type CheckEvidence } from "@infill/schemas/checks";
import { checkLabel, type Requirement, type RequirementInput, type RequirementReport, type CheckResult } from "@infill/schemas";

export type Spec = {
    revision: number;
    approvals: Record<string, { fingerprint: string; title: string; target?: string }>;
    reviews: Record<string, { seq: number; verdict: "pass" | "fail" }>;
};
export type Declaration = Omit<Requirement, "confirmed">;

export function assess(spec: Spec, seq: number | null, v?: CheckEvidence, previous?: RequirementReport, declarations?: Declaration[]): RequirementReport {
    const definitions = declarations ?? previous?.items.filter((i) => i.approval !== "removed" && i.approval !== "unverified") ?? [];
    const incomplete = definitions.some((row) => row.discoveryError);
    const items: RequirementReport["items"] = definitions.map((row) => {
        const approval = Object.hasOwn(spec.approvals, row.id) ? spec.approvals[row.id] : undefined;
        const confirmed = !!approval && approval.fingerprint === row.fingerprint;
        const item: Requirement = {
            ...row,
            confirmed,
            approval: approval && !confirmed ? "changed" : undefined,
            previousTarget: approval && !confirmed ? approval.target : undefined,
        };
        let result: CheckResult = { status: "pending" };
        if (v) {
            const review = Object.hasOwn(spec.reviews, item.id) ? spec.reviews[item.id] : undefined;
            if (item.check.kind === "manual" && review) {
                result = review.seq === seq ? { status: review.verdict } : { status: "stale", detail: "Last reviewed on v" + review.seq };
            } else result = item.execution ?? evaluateBuiltin(item.check, v);
            const prior = previous?.items.find((p) => p.id === item.id && p.fingerprint === item.fingerprint);
            if (result.status === "fail" && prior && previous?.seq) {
                if (prior.result.regressionFrom) result = { ...result, regressionFrom: prior.result.regressionFrom };
                else if (previous.seq !== seq && prior.result.status === "pass") result = { ...result, regressionFrom: previous.seq };
            }
        }
        return { ...item, result };
    });
    for (const [id, approval] of Object.entries(spec.approvals)) {
        if (!items.some((i) => i.id === id))
            items.push({
                id,
                title: approval.title,
                confirmed: false,
                check: { kind: "python" },
                approval: incomplete ? "unverified" : "removed",
                previousTarget: approval.target,
                result: incomplete
                    ? { status: "inconclusive", detail: "Checks could not finish. This approval is still saved." }
                    : { status: "stale", detail: "Approved check removed. Review this change." },
            });
    }
    return { revision: spec.revision, seq, items };
}

// The form writes a regular Python call. Python string literals share JSON's
// escaping for quotes, slash and control characters.
export function helperFingerprint(item: RequirementInput) {
    return createHash("sha256").update(helper(item, "")).digest("hex");
}

export function helper(item: RequirementInput, id: string, prefix = "check") {
    const c = item.check;
    const args: string[] = [];
    let method: string;
    if ("part" in c && c.part) args.push(JSON.stringify(c.part));
    switch (c.kind) {
        case "python":
            throw new Error("Custom checks are edited at their definition");
        case "manual":
            method = "manual";
            break;
        case "joints":
            method = "joints";
            break;
        case "rule":
            method = c.rule === "fits" ? "fits_printer" : "no_supports";
            break;
        default: {
            method = c.kind === "plates" ? "plate_count" : c.metric === "wall" ? "min_wall" : c.metric;
            const t = c.target;
            args.push({ lte: "max", gte: "min", eq: "exactly" }[t.op] + "=" + t.value);
            if (t.op === "eq") args.push("tolerance=" + t.tolerance);
        }
    }
    args.push("description=" + JSON.stringify(item.title), "key=" + JSON.stringify(id));
    return prefix + "." + method + "(" + args.join(", ") + ")";
}
export function formatRequirements(report: RequirementReport, compact = false) {
    const { items, seq } = report;
    if (!items.length) return "No design checks.";
    const passed = items.filter((i) => i.result.status === "pass").length;
    const lines = ["Checks (" + (seq ? "v" + seq : "awaiting build") + ") · " + passed + "/" + items.length + " passed"];
    for (const i of items) {
        const r = i.result;
        if (compact && r.status === "pass" && !i.approval) continue;
        lines.push(
            [
                r.status.toUpperCase(),
                r.regressionFrom ? "regression from v" + r.regressionFrom : "",
                i.approval ? "[approved check " + i.approval + "]" : i.confirmed ? "" : "[proposed]",
                i.previousTarget ? "Previously approved " + i.previousTarget : "",
                i.source ? i.source.file + ":" + i.source.line : "",
                JSON.stringify(i.title),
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

import { createHash } from "node:crypto";
import { evaluateBuiltin, type CheckEvidence } from "@infill/schemas/checks";
import { checkLabel, type CheckResult, type Requirement, type RequirementInput, type RequirementReport } from "@infill/schemas";

export function checkFailed(result: CheckResult | undefined) {
    return result?.status === "fail" || result?.status === "error";
}

export function assess(
    revision: number,
    seq: number,
    v: CheckEvidence,
    previous: RequirementReport | undefined,
    declarations: Requirement[],
): RequirementReport {
    const prior = new Map(previous?.items.filter((i) => !i.discoveryError).map((i) => [i.id, i]));
    const incomplete = declarations.some((i) => i.discoveryError);
    const changes: NonNullable<RequirementReport["changes"]> = [];
    const items = declarations.map((item) => {
        const before = prior.get(item.id);
        prior.delete(item.id);
        const result = item.execution ?? evaluateBuiltin(item.check, v);
        if (before && before.fingerprint !== item.fingerprint) {
            changes.push({ id: item.id, title: before.title, previousTarget: checkLabel(before.check), kind: "changed" });
        }
        if (before && !item.discoveryError && checkFailed(result)) {
            const regressionFrom = before.result.status === "pass" ? previous?.seq : before.result.regressionFrom;
            if (regressionFrom) return { ...item, result: { ...result, regressionFrom } };
        }
        return { ...item, result };
    });
    // Carry a missing definition through interrupted runs. Only complete discovery proves removal.
    const missing = [...prior.values()].map((i) => ({ id: i.id, title: i.title, previousTarget: checkLabel(i.check) }));
    for (const c of previous?.changes ?? []) if (c.kind === "unverified" && !items.some((i) => i.id === c.id)) missing.push(c);
    for (const c of missing) changes.push({ ...c, kind: incomplete ? "unverified" : "removed" });
    return { revision, seq, items, ...(changes.length ? { changes } : {}) };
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
    const lines: string[] = [];
    if (report.unbuiltFiles?.length)
        lines.push(
            "Unbuilt changes in " +
                report.unbuiltFiles.join(", ") +
                ". " +
                (seq ? "Results describe the last build only." : "No successful build yet.") +
                " Use view before editing and build before relying on results.",
        );
    const passed = items.filter((i) => i.result.status === "pass").length;
    lines.push(items.length ? "Checks (v" + seq + ") · " + passed + "/" + items.length + " passed" : "No design checks.");
    for (const c of report.changes ?? []) lines.push(c.kind.toUpperCase() + " check " + JSON.stringify(c.title) + " · previously " + c.previousTarget);
    for (const i of items) {
        const r = i.result;
        if (compact && r.status === "pass" && !report.changes?.some((c) => c.id === i.id)) continue;
        lines.push(
            [
                r.status.toUpperCase(),
                r.regressionFrom ? "regression from v" + r.regressionFrom : "",
                "key=" + JSON.stringify(i.id),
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

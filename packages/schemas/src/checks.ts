// Pure checks on a completed build. The inspector previews these locally and the
// server computes the authoritative version snapshot from the same measurements.
import { isPrintedPart, printedParts, type VersionSummary } from "./index.ts";
import type { RequirementCheck, CheckResult } from "./requirements.ts";
export type CheckEvidence = Pick<VersionSummary, "instances" | "parts" | "plates" | "joints">;
const unknown = (detail: string): CheckResult => ({ status: "inconclusive", detail });
const verdict = (pass: boolean, detail?: string): CheckResult => ({ status: pass ? "pass" : "fail", detail });

function measure(c: Extract<RequirementCheck, { kind: "measure" | "plates" }>, actual: number): CheckResult {
    if (!Number.isFinite(actual)) return unknown("Measurement unavailable");
    const t = c.target;
    const delta = actual - t.value;
    // Ignore numerical noise at a CAD boundary, compare at the precision of the saved summary.
    const epsilon = 1e-8;
    const pass = t.op === "lte" ? delta <= epsilon : t.op === "gte" ? delta >= -epsilon : Math.abs(delta) <= t.tolerance + epsilon;
    return { ...verdict(pass), actual };
}

export function evaluateBuiltin(c: RequirementCheck, v: CheckEvidence): CheckResult {
    if (c.kind === "python") return { status: "pending" };
    if (c.kind === "joints") {
        if (!v.joints.length) return unknown("No joints declared");
        const failed = v.joints.find((j) => j.verdict === "fail");
        if (failed) return verdict(false, failed.a + " ↔ " + failed.b + " · " + failed.state);
        return v.joints.every((j) => j.verdict === "pass") ? verdict(true) : unknown("Some joints could not be verified");
    }
    // The checks are about what gets printed. A part that isn't can still be measured by name, its size and copies: also
    // in a model that prints nothing yet (the thing to design around, before its mount).
    const named = c.kind !== "plates" && c.part ? v.parts.find((p) => p.name === c.part) : undefined;
    if (named && !isPrintedPart(named)) {
        if (c.kind !== "measure" || c.metric === "wall") return unknown("Not printed · " + named.name + " is a " + named.kind + " part");
        return measure(c, c.metric === "copies" ? named.count : named.size[{ width: 0, depth: 1, height: 2 }[c.metric]]!);
    }
    const printed = printedParts(v.parts);
    if (!printed.length) return unknown("No parts");
    if (c.kind === "plates") {
        if (!v.plates.length || printed.some((p) => !p.fitsBuildVolume)) return unknown("Incomplete plate layout");
        return measure(c, v.plates.length);
    }
    const parts = c.part ? printed.filter((p) => p.name === c.part) : printed;
    if (!parts.length) return unknown("Part missing · " + c.part);
    if (c.kind === "rule") {
        const bad = parts.find((p) => (c.rule === "fits" ? !p.fitsBuildVolume : p.supports && p.supports !== "none"));
        if (bad) return verdict(false, bad.name + " · " + (c.rule === "fits" ? "Too large" : bad.supports + " supports"));
        if (c.rule === "supports" && parts.some((p) => !p.supports)) return unknown("Support estimate unavailable");
        return verdict(true);
    }
    if (c.metric === "copies")
        return measure(
            c,
            parts.reduce((n, p) => n + p.count, 0),
        );
    if (c.metric === "wall") {
        const values = parts.flatMap((p) => (p.thinnestWall == null ? [] : [p.thinnestWall]));
        if (values.length !== parts.length) return unknown("Missing wall sample");
        return measure(c, Math.min(...values));
    }
    const axis = { width: 0, depth: 1, height: 2 }[c.metric];
    if (c.part) return measure(c, parts[0]!.size[axis]!);
    const made = new Set(printed.map((p) => p.name));
    const instances = v.instances.filter((i) => made.has(i.part));
    if (!instances.length) return unknown("Missing assembly bounds");
    const min = Math.min(...instances.map((i) => i.boundsMin[axis]!));
    const max = Math.max(...instances.map((i) => i.boundsMax[axis]!));
    return measure(c, Number((max - min).toFixed(3)));
}

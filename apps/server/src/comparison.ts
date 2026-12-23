import { checkFailed } from "./requirements.ts";
import { createHash } from "node:crypto";
import {
    checkLabel,
    checkChanges,
    describeChange,
    describePrintSettings,
    isPrintedPart,
    partChanges,
    type Comparison,
    type InstanceSummary,
    type MeshPayload,
    type VersionSummary,
    type ValueChange,
    type RequirementReport,
} from "@infill/schemas";

type Value = ValueChange["before"];
function add(list: ValueChange[], name: string, before: Value, after: Value, unit?: string, part?: string) {
    if (before !== after) list.push({ name, before, after, unit, part });
}

function hashes(mesh: MeshPayload) {
    return new Map(mesh.parts.map((p) => [p.name, createHash("sha256").update(p.positions).update(":").update(p.indices).digest("hex")]));
}

function compareChecks(a: VersionSummary, b: VersionSummary, d: Comparison) {
    type Item = RequirementReport["items"][number];
    const side = (i: Item | undefined) =>
        i ? { part: "part" in i.check ? i.check.part : undefined, target: checkLabel(i.check), result: i.result } : undefined;
    const items = (v: VersionSummary) => new Map(v.requirements?.items.filter((i) => !i.discoveryError).map((i) => [i.id, i]));
    const old = items(a),
        next = items(b);
    const incomplete = (v: VersionSummary) => v.requirements?.items.some((i) => i.discoveryError);
    for (const v of [a, b]) if (incomplete(v)) d.notes.push("Incomplete check discovery on v" + v.seq + ". Missing checks are unverified.");
    for (const id of new Set([...old.keys(), ...next.keys()])) {
        const x = old.get(id),
            y = next.get(id);
        let kind: Comparison["checks"][number]["kind"];
        // A pass that now fails or errors is a regression whatever else changed. A reworded or retargeted check keeps
        // its "changed" kind so a relaxed limit never reads as a recovery.
        const regressed = x?.result.status === "pass" && checkFailed(y?.result);
        if (!x) kind = incomplete(a) ? "unverified" : "added";
        else if (!y) kind = incomplete(b) ? "unverified" : "removed";
        else if (x.title !== y.title || x.fingerprint !== y.fingerprint || checkLabel(x.check) !== checkLabel(y.check)) kind = "changed";
        else if (regressed) kind = "regression";
        else if (checkFailed(x.result) && y.result.status === "pass") kind = "recovered";
        else if (x.result.status !== y.result.status || x.result.actual !== y.result.actual || x.result.detail !== y.result.detail) kind = "result";
        else continue;
        d.checks.push({ id, title: (y ?? x)!.title, kind, regressed, before: side(x), after: side(y) });
    }
    d.checks.sort((x, y) => Number(y.regressed) - Number(x.regressed));
}

// Compare placement sets first so renumbering identical copies isn't motion.
const differs = (a: number[], b: number[], position: boolean) => a.some((v, i) => (i % 4 === 3) === position && Math.abs(v - b[i]!) > 1e-6);
function placements(a: VersionSummary, b: VersionSummary, left: MeshPayload, right: MeshPayload, oldName: string, newName: string) {
    const after = right.instances.filter((i) => i.part === newName);
    const before = left.instances
        .filter((i) => i.part === oldName)
        .filter(({ matrix }) => {
            const index = after.findIndex((n) => !differs(matrix, n.matrix, true) && !differs(matrix, n.matrix, false));
            if (index < 0) return true;
            after.splice(index, 1);
            return false;
        });
    const pose = (instances: InstanceSummary[], part: string, instance?: string) => {
        if (!instance) return;
        const match = instances.find((x) => x.part === part && x.name === instance);
        if (match) return { name: match.name, position: match.position, rotation: match.rotation };
    };
    const pairs = Array.from({ length: Math.max(before.length, after.length) }, (_, i) => ({
        before: pose(a.instances, oldName, before[i]?.name),
        after: pose(b.instances, newName, after[i]?.name),
    }));
    return {
        moved: before.some(({ matrix }, i) => after[i] && differs(matrix, after[i].matrix, true)),
        rotated: before.some(({ matrix }, i) => after[i] && differs(matrix, after[i].matrix, false)),
        uncertain: Math.min(before.length, after.length) > 0 && pairs.length > 1,
        placements: pairs.length ? pairs : undefined,
    };
}
export function compare(a: VersionSummary, b: VersionSummary, left: MeshPayload, right: MeshPayload): Comparison {
    const d: Comparison = { from: a.seq, to: b.seq, parts: [], parameters: [], printing: [], checks: [], notes: [] };
    compareChecks(a, b, d);
    const old = hashes(left),
        next = hashes(right);
    const unmatched = a.parts.filter((p) => !next.has(p.name));
    const added = b.parts.filter((p) => !old.has(p.name));
    const paired = new Set<string>();
    for (const y of b.parts) {
        let x = a.parts.find((p) => p.name === y.name);
        if (!x) {
            const hash = next.get(y.name);
            const candidates = unmatched.filter((p) => old.get(p.name) === hash);
            if (candidates.length === 1 && added.filter((p) => next.get(p.name) === hash).length === 1) x = candidates[0];
            else if (candidates.length && !d.notes.includes("Ambiguous renames shown as additions and removals."))
                d.notes.push("Ambiguous renames shown as additions and removals.");
        }
        const changes: ValueChange[] = [];
        if (!x) {
            add(changes, "Copies", 0, y.count);
            // Say so when what came (or, below, went) isn't one more thing to print.
            if (!isPrintedPart(y)) add(changes, "Kind", null, y.kind);
            d.parts.push({ name: y.name, kind: "added", moved: false, rotated: false, changes });
            continue;
        }
        paired.add(x.name);
        const { moved, rotated, uncertain, placements: poses } = placements(a, b, left, right, x.name, y.name);
        if (uncertain) d.notes.push(y.name + ": copy placements compared by order after matching unchanged copies.");
        for (const [i, label] of ["Width", "Depth", "Height"].entries()) add(changes, label, x.size[i]!, y.size[i]!, "mm");
        add(changes, "Solid volume", x.volume, y.volume, "mm³");
        const geometry = changes.length || x.area !== y.area ? "changed" : old.get(x.name) !== next.get(y.name) ? "mesh differs" : "same";
        add(changes, "Copies", x.count, y.count);
        // A part turned into a reference part (or back) keeps its shape and leaves (or joins) the print.
        add(changes, "Kind", x.kind, y.kind);
        add(changes, "Color", left.parts.find((p) => p.name === x.name)?.color ?? null, right.parts.find((p) => p.name === y.name)?.color ?? null);
        const renamed = x.name !== y.name;
        if (renamed || moved || rotated || changes.length || geometry !== "same")
            d.parts.push({
                name: y.name,
                previousName: renamed ? x.name : undefined,
                kind: renamed ? "likely rename" : "modified",
                geometry,
                moved,
                rotated,
                placements: poses,
                changes,
            });
        // Printing is compared where there is printing on both sides.
        if (!isPrintedPart(x) || !isPrintedPart(y)) continue;
        for (const [key, label] of [
            ["printDown", "Print orientation"],
            ["fitsBuildVolume", "Fits printer"],
            ["supports", "Supports"],
            ["material", "Material"],
            ["spares", "Spares"],
            ["thinnestWall", "Thinnest sampled wall"],
        ] as const) {
            // Sampling varies slightly with tessellation. A check crossing its limit is always reported above.
            if (key === "thinnestWall" && x.thinnestWall != null && y.thinnestWall != null && Math.abs(x.thinnestWall - y.thinnestWall) < 0.01) continue;
            add(d.printing, y.name + " · " + label, x[key] ?? null, y[key] ?? null, key === "thinnestWall" ? "mm" : undefined, y.name);
        }
    }
    for (const x of a.parts)
        if (!paired.has(x.name)) {
            const changes: ValueChange[] = [{ name: "Copies", before: x.count, after: 0 }];
            if (!isPrintedPart(x)) add(changes, "Kind", x.kind, null);
            d.parts.push({ name: x.name, kind: "removed", moved: false, rotated: false, changes });
        }
    if (d.parts.some((p) => p.geometry === "mesh differs"))
        d.notes.push("Mesh differences may reflect a shape change or different tessellation. Inspect before drawing conclusions.");
    for (const name of new Set([...a.params, ...b.params].map((p) => p.name))) {
        const x = a.params.find((p) => p.name === name),
            y = b.params.find((p) => p.name === name);
        add(d.parameters, name, x?.value ?? null, y?.value ?? null, y?.unit ?? x?.unit ?? undefined);
    }
    add(d.printing, "Print plates", a.plates.length, b.plates.length);
    const printer = (v: VersionSummary) => `${v.profile.printer.name} · ${v.profile.material.name}`;
    add(d.printing, "Printer", printer(a), printer(b));
    add(d.printing, "Print settings", describePrintSettings(a.profile.print), describePrintSettings(b.profile.print));
    if (printer(a) !== printer(b)) d.notes.push("Printer or material changed. Printing estimates and check results may reflect different settings.");
    for (const issue of new Set([...a.problems, ...b.problems]))
        add(d.printing, issue, a.problems.includes(issue) ? "Present" : null, b.problems.includes(issue) ? "Present" : null);
    return d;
}

export function describeComparison(d: Comparison, compact = false) {
    const rows = [
        ...d.checks.map((c) => {
            const { label, result, target } = checkChanges(c);
            return [c.title, label, result, target].join(" · ");
        }),
        ...d.parts.map((p) => [p.name, partChanges(p), ...p.changes.map((c) => c.name + " " + describeChange(c))].join(" · ")),
        ...[...d.parameters, ...d.printing].map((c) => c.name + " " + describeChange(c)),
    ];
    return [
        "v" + d.from + " → v" + d.to,
        ...d.notes,
        ...(rows.length ? (compact ? rows.slice(0, 5) : rows) : ["No tracked changes."]),
        ...(compact && rows.length > 5 ? ["+" + (rows.length - 5) + " more. Call compare_versions for details."] : []),
    ].join("\n");
}

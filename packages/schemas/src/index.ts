// Shared types and schemas for the Infill server, web app and scene package.
import { z } from "zod";
import { RequirementReportSchema } from "./requirements.ts";
export * from "./requirements.ts";

// ---------------------------------------------------------------------------
// Geometry payloads (produced by the Python worker, rendered by @infill/scene)
// ---------------------------------------------------------------------------

/**
 * What a part is to the build. "printed" (infill.Part) is what the plates, print checks and exports are about. "reference"
 * (infill.ReferencePart) is something the printed parts fit around: in the assembly, its joints and its overlap checks, and
 * never printed. Other kinds of part that aren't printed (bought hardware, say) would join it here.
 */
export const PART_KINDS = ["printed", "reference"] as const;
export type PartKind = (typeof PART_KINDS)[number];

/** Base64-encoded little-endian typed array buffers keep payloads compact in JSON. */
export const PartMeshSchema = z.object({
    name: z.string(),
    color: z.string().nullable(),
    /** Set on parts that aren't printed; a reference part is drawn see-through. Absent on printed parts, as on every mesh saved before part kinds. */
    kind: z.enum(PART_KINDS).optional(),
    /** Float32Array, xyz triplets in mm. Each face has its own vertices (sharp edges between faces). */
    positions: z.string(),
    /** Uint32Array, triangle vertex indices. */
    indices: z.string(),
    /** Per face: [firstTriangle, triangleCount]. Index = face id within the part. */
    faceRanges: z.array(z.tuple([z.number(), z.number()])),
    /** Float32Array, polyline points (xyz) of all B-rep edges, concatenated. */
    edgePositions: z.string(),
    /** Per edge: [firstPoint, pointCount]. Index = edge id within the part. */
    edgeRanges: z.array(z.tuple([z.number(), z.number()])),
    /** Float32Array, xyz of every B-rep vertex. Index = vertex id within the part. */
    vertexPositions: z.string(),
});
export type PartMesh = z.infer<typeof PartMeshSchema>;

export const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

/** Row-major 4×4 transform (16 numbers), mm. */
export const Matrix4Schema = z.array(z.number()).length(16);
export type Matrix4 = z.infer<typeof Matrix4Schema>;

/** One placement of a part's mesh in the assembly. Part meshes are in the part's own (modeled) frame. */
export const InstanceMeshSchema = z.object({ name: z.string(), part: z.string(), matrix: Matrix4Schema });
export type InstanceMesh = z.infer<typeof InstanceMeshSchema>;

/** One print plate: every copy in print orientation, positioned with the origin at the plate center. */
export const PlateLayoutSchema = z.object({
    index: z.number().int(),
    material: z.string(),
    size: Vec3Schema,
    items: z.array(z.object({ part: z.string(), name: z.string(), matrix: Matrix4Schema })),
});
export type PlateLayout = z.infer<typeof PlateLayoutSchema>;

export const MeshPayloadSchema = z.object({
    parts: z.array(PartMeshSchema),
    instances: z.array(InstanceMeshSchema),
    plates: z.array(PlateLayoutSchema),
    /** Assembled bounds. */
    bbox: z.object({ min: Vec3Schema, max: Vec3Schema }).nullable(),
    /** Display color per part name, assigned when the version is saved so a part keeps its color across versions. */
    colors: z.record(z.string(), z.string()).optional(),
});
export type MeshPayload = z.infer<typeof MeshPayloadSchema>;

/** Default colors for parts the model doesn't color itself. */
export const PART_PALETTE = ["#4C8BF5", "#F59E0B", "#10B981", "#EF4444", "#8B5CF6", "#EC4899"];
/** Reference parts the model doesn't color are a neutral grey: the palette is for what gets printed. */
export const REFERENCE_COLOR = "#7C8794";
type Colored = Pick<MeshPayload, "parts" | "colors">;

function automaticColor(mesh: Colored, name: string, index: number) {
    return mesh.colors && Object.hasOwn(mesh.colors, name) ? mesh.colors[name]! : PART_PALETTE[index % PART_PALETTE.length]!;
}

/** Model colors override the saved palette. Older versions use the part's position. */
export function partColors(mesh: Colored): Record<string, string> {
    return Object.fromEntries(mesh.parts.map((p, i) => [p.name, p.color ?? (p.kind === "reference" ? REFERENCE_COLOR : automaticColor(mesh, p.name, i))]));
}

/** Reserve existing automatic colors first. Removing an explicit color returns the part to the palette. */
export function assignPartColors(mesh: Colored, previous: Colored | null): Record<string, string> {
    const inherited = new Map<string, string>();
    previous?.parts.forEach((p, i) => {
        if (p.color == null && p.kind !== "reference") inherited.set(p.name, automaticColor(previous, p.name, i));
    });
    const colors = new Map<string, string>();
    const uses = new Map<string, number>();
    const count = (color: string) => uses.get(color) ?? 0;
    function assign(name: string, color: string) {
        colors.set(name, color);
        const key = color.toUpperCase();
        uses.set(key, count(key) + 1);
    }
    // Reference parts take no palette color, and theirs doesn't keep one from the printed parts.
    const printed = mesh.parts.filter((p) => p.kind !== "reference");
    for (const p of printed) {
        const color = p.color ?? inherited.get(p.name);
        if (color !== undefined) assign(p.name, color);
    }
    for (const p of printed) {
        if (!colors.has(p.name))
            assign(
                p.name,
                PART_PALETTE.reduce((best, c) => (count(c) < count(best) ? c : best)),
            );
    }
    return Object.fromEntries(colors);
}

/** Assembled or one plate (1-based). View-only: switching never builds or creates a version. */
export type Layout = { kind: "assembled" } | { kind: "plate"; index: number };

// ---------------------------------------------------------------------------
// Build results
// ---------------------------------------------------------------------------

/** What every part has, whatever its kind: its shape as modeled and how often it is in the assembly. */
const PartGeometrySchema = z.object({
    source: z.object({ file: z.string(), line: z.number() }).optional(),
    name: z.string(),
    bboxMin: Vec3Schema,
    bboxMax: Vec3Schema,
    size: Vec3Schema,
    volume: z.number(),
    area: z.number(),
    valid: z.boolean(),
    solids: z.number(),
    faces: z.number(),
    edges: z.number(),
    /** Instances in the assembly. */
    count: z.number(),
});

/** A printed part (infill.Part), with what the checks in its print orientation found. */
export const PrintedPartSummarySchema = PartGeometrySchema.extend({
    /** Versions saved before part kinds have none: every part was printed then. */
    kind: z.literal("printed").default("printed"),
    /** Downward-facing area steeper than the profile's overhang limit, in print orientation, mm². */
    overhangArea: z.number().optional(),
    /** Thinnest wall found by ray sampling, mm (null when not measured). */
    thinnestWall: z.number().nullable().optional(),
    /** Where the thinnest wall is, model coordinates. */
    thinnestAt: Vec3Schema.nullable().optional(),
    minWall: z.number().optional(),
    // Print orientation and counts.
    /** The part's own axis that faces the plate: -Z, +Z, -X, +X, -Y, +Y. */
    printDown: z.string(),
    spares: z.number(),
    material: z.string(),
    /** Size in print orientation. */
    printSize: Vec3Schema,
    fitsBuildVolume: z.boolean(),
    supports: z.enum(["none", "optional", "needed"]).optional(),
    /** Overhang area that is wide enough to need supports, mm². */
    supportArea: z.number().optional(),
    /** Steepest overhang, degrees from vertical. */
    steepest: z.number().optional(),
    /** Where the overhangs are, in model coordinates. */
    supportsAt: z.string().optional(),
    /** Narrow overhangs (holes, grooves, lips) that bridge without supports. */
    narrowOverhangs: z.number().optional(),
    narrowWidth: z.number().optional(),
});
export type PrintedPartSummary = z.infer<typeof PrintedPartSummarySchema>;

/** A reference part (infill.ReferencePart): its shape and its copies, and nothing about printing. */
export const ReferencePartSummarySchema = PartGeometrySchema.extend({ kind: z.literal("reference") });
export type ReferencePartSummary = z.infer<typeof ReferencePartSummarySchema>;

/** Any part of the assembly. Only a printed one has print facts, so reading those means asking for its kind first. */
export const PartSummarySchema = z.union([ReferencePartSummarySchema, PrintedPartSummarySchema]);
export type PartSummary = z.infer<typeof PartSummarySchema>;

export function isPrintedPart(part: PartSummary): part is PrintedPartSummary {
    return part.kind === "printed";
}

/** The parts that get printed: what the print check, the plates, exports and the printer's build volume are about. */
export function printedParts(parts: readonly PartSummary[]): PrintedPartSummary[] {
    return parts.filter(isPrintedPart);
}

export const ParamSchema = z.object({
    name: z.string(),
    value: z.union([z.number(), z.string(), z.boolean()]),
    default: z.union([z.number(), z.string(), z.boolean()]),
    unit: z.string().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    choices: z.array(z.union([z.number(), z.string()])).nullable(),
    doc: z.string().nullable(),
});
export type Param = z.infer<typeof ParamSchema>;

export const BuildErrorSchema = z.object({
    type: z.string(),
    message: z.string(),
    /** Line in the failing project file, when the error can be traced to one. */
    line: z.number().nullable(),
    file: z.string().nullable(),
    code: z.string().nullable(),
    traceback: z.string(),
});
export type BuildError = z.infer<typeof BuildErrorSchema>;

export const InstanceSummarySchema = z.object({
    name: z.string(),
    part: z.string(),
    position: Vec3Schema,
    /** Rotation in degrees about X, Y, Z (as in Rot(x, y, z)). */
    rotation: Vec3Schema,
    boundsMin: Vec3Schema,
    boundsMax: Vec3Schema,
});
export type InstanceSummary = z.infer<typeof InstanceSummarySchema>;

export const JointSummarySchema = z.object({
    a: z.string(),
    b: z.string(),
    kind: z.string(),
    ok: z.boolean(),
    verdict: z.enum(["pass", "fail", "inconclusive", "skipped"]).optional(),
    /** The verdict in words, e.g. "radial gap 0.20 mm at ⌀3.0 (sliding expects 0.20 ✓)". */
    state: z.string(),
    gap: z.number().optional(),
    radialGap: z.number().optional(),
    flatGap: z.number().optional(),
    /** A press fit whose parts overlap on purpose: how deep, per side. */
    squeeze: z.number().optional(),
    contactArea: z.number().optional(),
    overlap: z.number().optional(),
    /** Hinges: the last free angle. */
    freeTo: z.number().nullable().optional(),
});
export type JointSummary = z.infer<typeof JointSummarySchema>;

export const PlateSummarySchema = z.object({
    index: z.number().int(),
    material: z.string(),
    items: z.array(z.object({ part: z.string(), count: z.number() })),
});
export type PlateSummary = z.infer<typeof PlateSummarySchema>;

/** What a build found beyond the parts: errors, the assembly and the plates. */
export const BuildChecksSchema = z.object({
    /** Errors (overlaps, parts that don't fit, several solids in a part, blocked hinges). The version is still saved. */
    problems: z.array(z.string()),
    /** What model() returned; null when the build failed. */
    assembly: z.object({ name: z.string() }).nullable(),
    instances: z.array(InstanceSummarySchema),
    joints: z.array(JointSummarySchema),
    plates: z.array(PlateSummarySchema),
});
export type BuildChecks = z.infer<typeof BuildChecksSchema>;

export const WorkerBuildResultSchema = BuildChecksSchema.extend({
    geometryDigest: z.string().optional(),
    ok: z.boolean(),
    /** Every part of the assembly, in the model's order. */
    parts: z.array(PartSummarySchema),
    params: z.array(ParamSchema),
    warnings: z.array(z.string()),
    stdout: z.string(),
    error: BuildErrorSchema.nullable(),
    mesh: MeshPayloadSchema.nullable(),
    durationMs: z.number(),
});
export type WorkerBuildResult = z.infer<typeof WorkerBuildResultSchema>;

// ---------------------------------------------------------------------------
// Printer profiles
// ---------------------------------------------------------------------------

export type FitKind = "press" | "snug" | "sliding" | "loose";

export const PrinterSchema = z.object({
    id: z.string(),
    name: z.string(),
    buildVolume: Vec3Schema,
    /** The bed carries the print front to back (Y), so plates put a part's long side that way. Versions built before this lack it. */
    movingBed: z.boolean().optional(),
});
export type Printer = z.infer<typeof PrinterSchema>;

export const MaterialSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** Clearance per side, in mm, between mating printed parts. */
    clearances: z.object({ press: z.number(), snug: z.number(), sliding: z.number(), loose: z.number() }),
});
export type Material = z.infer<typeof MaterialSchema>;

const PrintQualitySchema = z.enum(["standard", "fine", "strong"]);
export type PrintQuality = z.infer<typeof PrintQualitySchema>;

/** The infill patterns a project can pick, by Bambu Studio's own ids: a few that differ in use, out of its two dozen. */
export const INFILL_PATTERNS = [
    { id: "grid", name: "Grid" },
    { id: "gyroid", name: "Gyroid" },
    { id: "cubic", name: "Cubic" },
    { id: "honeycomb", name: "Honeycomb" },
    { id: "lightning", name: "Lightning" },
] as const;
export type InfillPattern = (typeof INFILL_PATTERNS)[number]["id"];

/** What a design may set on top of its quality's preset. Everything else is the slicer's. */
const PrintOverridesSchema = z.object({
    /** Wall loops. */
    walls: z.number().int().min(1).max(20).optional(),
    wallType: z.enum(["classic", "arachne"]).optional(),
    /** Percent. */
    infill: z.number().int().min(0).max(100).optional(),
    /** Not kept with 0 or 100% infill (hasInfillPattern). */
    infillPattern: z.enum(INFILL_PATTERNS.map((p) => p.id)).optional(),
    /** Always or never; without it the slicer decides. */
    brim: z.boolean().optional(),
});
export type PrintOverrides = z.infer<typeof PrintOverridesSchema>;

/** How a project prints: a quality, which picks one of the printer's own presets, and what this design needs besides. */
export const PrintSettingsSchema = PrintOverridesSchema.extend({ quality: PrintQualitySchema });
export type PrintSettings = z.infer<typeof PrintSettingsSchema>;

/** A project's printer, nozzle, material and print settings (each project has its own), sent to the worker with every build. */
export const PrinterProfileSchema = z.object({
    printer: PrinterSchema,
    material: MaterialSchema,
    /** As chosen for the project. */
    print: PrintSettingsSchema,
    /** What that comes to on this printer: the slicer's preset, by its own name, and what is set on top of it. */
    process: PrintOverridesSchema.extend({ preset: z.string() }),
    nozzle: z.number(),
    layerHeight: z.number(),
    /** Walls thinner than this get a warning (2 extrusion lines). */
    minWall: z.number(),
    /** Overhangs steeper than this, measured from vertical, get a warning. */
    maxOverhangDeg: z.number(),
});
export type PrinterProfile = z.infer<typeof PrinterProfileSchema>;

export const PRINTERS: Printer[] = [
    { id: "bambu-a1-mini", name: "Bambu Lab A1 mini", buildVolume: [180, 180, 180], movingBed: true },
    { id: "bambu-a1", name: "Bambu Lab A1", buildVolume: [256, 256, 256], movingBed: true },
    { id: "bambu-p1s", name: "Bambu Lab P1S / P1P", buildVolume: [256, 256, 256] },
    { id: "bambu-x1c", name: "Bambu Lab X1 Carbon", buildVolume: [256, 256, 256] },
    { id: "bambu-h2d", name: "Bambu Lab H2D (single nozzle)", buildVolume: [325, 320, 325] },
];

// Starting points for a well-tuned Bambu printer. Calibrate with test coupons and adjust.
// press is line to line (PETG and ABS print a little fuller): on an accurate printer 0.1 mm per side falls apart.
export const MATERIALS: Material[] = [
    { id: "pla", name: "PLA", clearances: { press: 0, snug: 0.15, sliding: 0.2, loose: 0.3 } },
    { id: "petg", name: "PETG", clearances: { press: 0.05, snug: 0.2, sliding: 0.25, loose: 0.35 } },
    { id: "abs", name: "ABS / ASA", clearances: { press: 0.05, snug: 0.2, sliding: 0.25, loose: 0.35 } },
    { id: "tpu", name: "TPU", clearances: { press: 0, snug: 0.1, sliding: 0.25, loose: 0.4 } },
];

export const PRINT_QUALITIES: { id: PrintQuality; name: string; description: string }[] = [
    { id: "standard", name: "Standard", description: "Right for most parts." },
    { id: "fine", name: "Fine", description: "For thin details and smooth surfaces. Slower to print." },
    { id: "strong", name: "Strong", description: "For parts over 6 mm thick that carry load." },
];
export const DEFAULT_PRINT_SETTINGS: PrintSettings = { quality: "standard" };

/**
 * What a quality's preset has for the values a project can set, to show next to them: the same on every printer (the H2D's
 * strength preset with what is set on it below). Brim is left to the slicer. `npm run isolation` checks them.
 */
export const PRESET_VALUES: Record<PrintQuality, Required<Omit<PrintOverrides, "brim">>> = {
    standard: { walls: 2, wallType: "classic", infill: 15, infillPattern: "grid" },
    fine: { walls: 2, wallType: "classic", infill: 15, infillPattern: "gyroid" },
    strong: { walls: 6, wallType: "classic", infill: 25, infillPattern: "grid" },
};

/** Whether infill this dense has a pattern to pick: none has nothing to draw, and a solid part takes straight lines. */
export function hasInfillPattern(infill: number | undefined): boolean {
    return infill !== 0 && infill !== 100;
}

type PrintPreset = { preset: string; layerHeight: number; set?: PrintOverrides };

const bambuPresets = (suffix: string): Record<PrintQuality, PrintPreset> => ({
    standard: { preset: `0.20mm Standard @BBL ${suffix}`, layerHeight: 0.2 },
    fine: { preset: `0.12mm High Quality @BBL ${suffix}`, layerHeight: 0.12 },
    strong: { preset: `0.20mm Strength @BBL ${suffix}`, layerHeight: 0.2 },
});

/** Each quality as one of the printer's own presets for a 0.4 mm nozzle, by the name Bambu Studio has for it. */
const PRINT_PRESETS: Record<string, Record<PrintQuality, PrintPreset>> = {
    "bambu-a1-mini": bambuPresets("A1M"),
    "bambu-a1": bambuPresets("A1"),
    "bambu-p1s": bambuPresets("X1C"),
    "bambu-x1c": bambuPresets("X1C"),
    "bambu-h2d": {
        standard: { preset: "0.20mm Standard @BBL H2D", layerHeight: 0.2 },
        fine: { preset: "0.12mm Fine @BBL H2D", layerHeight: 0.12 },
        // It prints slower, but with the walls and infill of Standard: those are what the other printers' Strength adds.
        strong: { preset: "0.20mm Balanced Strength @BBL H2D", layerHeight: 0.2, set: { walls: 6, infill: 25 } },
    },
};

/** The materials Bambu Studio has no preset of for a printer. A 3MF for one holds the parts and no settings. */
const WITHOUT_PRESET: Record<string, string[]> = { "bambu-a1-mini": ["abs"] };

/** Whether a 3MF for this printer and material can be a Bambu Studio project, which carries the print settings. */
export function carriesPrintSettings(p: Pick<PrinterProfile, "printer" | "material">): boolean {
    return !WITHOUT_PRESET[p.printer.id]?.includes(p.material.id);
}

function printPreset(printer: Printer, quality: PrintQuality): PrintPreset {
    return PRINT_PRESETS[printer.id]![quality];
}

/** Only what is set: a value left out and one that is undefined are the same choice, and have to compare as equal. */
function onlySet<T extends object>(values: T): T {
    return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as T;
}

export function makeProfile(printerId: string, materialId: string, settings: PrintSettings = DEFAULT_PRINT_SETTINGS): PrinterProfile {
    const printer = PRINTERS.find((p) => p.id === printerId) ?? PRINTERS[2]!;
    const material = MATERIALS.find((m) => m.id === materialId) ?? MATERIALS[0]!;
    const print = onlySet(hasInfillPattern(settings.infill) ? settings : { ...settings, infillPattern: undefined });
    const { quality, ...overrides } = print;
    const { preset, layerHeight, set } = printPreset(printer, quality);
    const nozzle = 0.4;
    return {
        printer,
        material,
        print,
        process: { preset, ...set, ...overrides },
        nozzle,
        layerHeight,
        minWall: Math.round(nozzle * 2 * 100) / 100,
        maxOverhangDeg: 45,
    };
}

export const DEFAULT_PROFILE: PrinterProfile = makeProfile("bambu-p1s", "pla");

/**
 * Whether a part this size as printed fits the build volume, turned a quarter on the plate if need be: the worker's
 * check (printability.py), for the browser to ask about another printer before switching.
 */
export function fitsBuildVolume(size: readonly number[], volume: readonly number[]): boolean {
    const [sx = 0, sy = 0, sz = 0] = size;
    const [w = 0, d = 0, h = 0] = volume;
    const e = 1e-6;
    return sz <= h + e && ((sx <= w + e && sy <= d + e) || (sy <= w + e && sx <= d + e));
}

/** A profile as one string: two are the same when it is, and what differs otherwise is the printer, material or print settings. */
export function profileKey(p: PrinterProfile): string {
    const { quality, walls, wallType, infill, infillPattern, brim } = p.print;
    return [p.printer.id, p.material.id, p.nozzle, quality, walls, wallType, infill, infillPattern, brim].join("/");
}

/** A preset as people read it: "0.12 mm High Quality" for "0.12mm High Quality @BBL A1". */
export function presetName(preset: string): string {
    return preset.replace(/ @.*$/, "").replace(/^([\d.]+)mm /, "$1 mm ");
}

/** What is set on top of a preset, in words: ["3 walls", "Arachne walls"]. */
export function describeOverrides(o: PrintOverrides): string[] {
    const out: string[] = [];
    if (o.walls !== undefined) out.push(`${o.walls} wall${o.walls === 1 ? "" : "s"}`);
    if (o.wallType !== undefined) out.push(o.wallType === "arachne" ? "Arachne walls" : "Classic walls");
    if (o.infill !== undefined) out.push(`${o.infill}% infill`);
    if (o.infillPattern !== undefined) out.push(`${INFILL_PATTERNS.find((p) => p.id === o.infillPattern)!.name} infill`);
    if (o.brim !== undefined) out.push(o.brim ? "Brim" : "No brim");
    return out;
}

/** "Fine · 3 walls": the quality, and what the design sets besides. */
export function describePrintSettings(print: PrintSettings): string {
    return [PRINT_QUALITIES.find((q) => q.id === print.quality)!.name, ...describeOverrides(print)].join(" · ");
}

/** The slicer's preset and everything set on top of it: "0.12 mm High Quality, 3 walls". */
export function describeProcess(p: PrinterProfile): string {
    return [presetName(p.process.preset), ...describeOverrides(p.process)].join(", ");
}

/** Why a 3MF has no print settings, for a printer and material that carriesPrintSettings refuses. */
export function noPresetFor(p: Pick<PrinterProfile, "printer" | "material">): string {
    return `Bambu Studio has no ${p.material.name} preset for the ${p.printer.name}, so the 3MF holds the parts without print settings.`;
}

export function describeProfile(p: PrinterProfile): string {
    const c = p.material.clearances;
    const qualities = PRINT_QUALITIES.map((q) => {
        const profile = makeProfile(p.printer.id, p.material.id, { quality: q.id });
        return `${q.id} (${describeProcess(profile)}): ${q.description}`;
    });
    return [
        `Printer: ${p.printer.name}, build volume ${p.printer.buildVolume.join(" × ")} mm, ${p.nozzle} mm nozzle, ${p.layerHeight} mm layers${p.printer.movingBed ? ". Its bed moves front to back, so plates put each part's long side that way" : ""}`,
        `Material: ${p.material.name}`,
        `Print settings: ${describePrintSettings(p.print)} → ${describeProcess(p)} in Bambu Studio (set_print_settings changes them)`,
        ...(carriesPrintSettings(p) ? [] : [`${noPresetFor(p)} The user has to set them in Bambu Studio.`]),
        ...qualities.map((q) => `- ${q}`),
        `Clearance per side: press ${c.press} mm, snug ${c.snug} mm, sliding ${c.sliding} mm, loose ${c.loose} mm (use clearance("sliding") etc. in model code)`,
        `Checks: walls under ${p.minWall} mm and overhangs steeper than ${p.maxOverhangDeg}° from vertical are flagged`,
    ].join("\n");
}

// ---------------------------------------------------------------------------
// Projects and versions
// ---------------------------------------------------------------------------

/** Who made a version: a person, or an agent acting for one. */
const AuthorSchema = z.enum(["agent", "user"]);
export type Author = z.infer<typeof AuthorSchema>;
/** A person: who made a version or a change, or whose agent did. Someone a project is shared with sees the others by name. */
export const PersonSchema = z.object({ id: z.string(), name: z.string() });
export type Person = z.infer<typeof PersonSchema>;

export const ProjectSummarySchema = z.object({
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    latestVersion: z.number().int().nullable(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

/**
 * What the caller is to a project: its owner, or someone it is shared with. A viewer sees everything and changes nothing;
 * an editor changes it as its owner does, and so do their agents. Only the owner deletes the project or decides who it is
 * shared with.
 */
export const ProjectRoleSchema = z.enum(["owner", "editor", "viewer"]);
export type ProjectRole = z.infer<typeof ProjectRoleSchema>;

/** What someone a project is shared with may do: see it, or change it as its owner does (but not share or delete it). */
export const MemberRoleSchema = ProjectRoleSchema.exclude(["owner"]);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

/** Someone a project is shared with, as its owner sees them: the address it was shared with, not their account. */
export const ProjectMemberSchema = z.object({
    email: z.string(),
    role: MemberRoleSchema,
    invitedAt: z.string(),
});
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

/** Whose project it is and what the caller may do there: the list and the editor both say so. */
const AccessFields = {
    role: ProjectRoleSchema,
    /** The owner's name, on a project shared with the caller; null on the caller's own. */
    sharedBy: z.string().nullable(),
};

/** What a project card shows about the latest version, without loading the project. */
export const LatestBuildSchema = z.object({
    seq: z.number().int(),
    author: AuthorSchema,
    /** The person, or whose agent; null for a version from before versions said so. */
    by: PersonSchema.nullable(),
    summary: z.string(),
    createdAt: z.string(),
    problems: z.number().int(),
    warnings: z.number().int(),
    /** A part needs supports to print. */
    supports: z.boolean(),
});
export type LatestBuild = z.infer<typeof LatestBuildSchema>;

/** A project in the browser's project list. */
export const ProjectListItemSchema = ProjectSummarySchema.extend({ ...AccessFields, latest: LatestBuildSchema.nullable() });
export type ProjectListItem = z.infer<typeof ProjectListItemSchema>;

export const VersionSummarySchema = BuildChecksSchema.extend({
    requirements: RequirementReportSchema.optional(),
    projectId: z.string(),
    seq: z.number().int(),
    author: AuthorSchema,
    /** The person, or whose agent; null for a version from before versions said so. */
    by: PersonSchema.nullable(),
    summary: z.string(),
    createdAt: z.string(),
    /** Every part of the assembly, in the model's order. */
    parts: z.array(PartSummarySchema),
    params: z.array(ParamSchema),
    warnings: z.array(z.string()),
    /** profileKey of the profile the version was built for. */
    profileKey: z.string(),
    profile: PrinterProfileSchema,
});
export type VersionSummary = z.infer<typeof VersionSummarySchema>;

/** The agent's edits that are not built into a version yet: since its last edit, and the files they touch. */
/** An agent's unbuilt edits: since when, in which files, and whose agent it is. */
export const AgentEditsSchema = z.object({ since: z.string(), paths: z.array(z.string()), by: PersonSchema.nullable() });
export type AgentEdits = z.infer<typeof AgentEditsSchema>;

export const TimelineEntrySchema = VersionSummarySchema.pick({ seq: true, author: true, by: true, summary: true, createdAt: true });
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;
export const BuildStatusSchema = z.discriminatedUnion("state", [
    z.object({ state: z.literal("idle") }),
    z.object({ state: z.literal("building"), startedAt: z.string(), revision: z.number() }),
    z.object({ state: z.literal("failed"), error: BuildErrorSchema.nullable(), at: z.string(), revision: z.number() }),
]);
export const ProjectDetailSchema = ProjectSummarySchema.extend({
    ...AccessFields,
    requirements: RequirementReportSchema,
    files: z.record(z.string(), z.string()),
    versions: z.array(VersionSummarySchema),
    revision: z.number(),
    build: BuildStatusSchema,
    /** Set while the agent has unbuilt edits. A person's next edit takes over from it; its edits stay in the files. */
    agentEdits: AgentEditsSchema.nullable(),
    /** The printer, material and print settings the project builds for. */
    profile: PrinterProfileSchema,
});
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

// ---------------------------------------------------------------------------
// Picking, entity descriptors and links
// ---------------------------------------------------------------------------

export type EntityKind = "face" | "edge" | "vertex";

/** A picked B-rep entity. Ids are indices into part.faces() / .edges() / .vertices() of one build. */
export const EntityRefSchema = z.object({
    part: z.string(),
    /** The instance it was picked on, when the part is used more than once (geometry is the part's, as modeled). */
    instance: z.string().optional(),
    kind: z.enum(["face", "edge", "vertex"]),
    id: z.number().int().nonnegative(),
});
export type EntityRef = z.infer<typeof EntityRefSchema>;

/** A stable description of an entity, computed by the worker. Survives rebuilds; ids don't. */
export const EntityDescriptorSchema = EntityRefSchema.extend({
    /** Geometry type: plane, cylinder, cone, sphere, torus, bspline, … (faces); line, circle, … (edges); point (vertices). */
    type: z.string(),
    /** Short readable description, e.g. "top face (planar, +Z, 60 × 40 mm)". */
    label: z.string(),
    /** Center of mass (faces, edges) or position (vertices), mm. */
    center: Vec3Schema,
    /** A point on the entity itself (the center of a hole lies on its axis, not on the face). */
    point: Vec3Schema,
    bboxMin: Vec3Schema,
    bboxMax: Vec3Schema,
    size: Vec3Schema,
    /** The whole part's bounding box, so matching can compare positions relative to the part after a resize. */
    partMin: Vec3Schema.optional(),
    partMax: Vec3Schema.optional(),
    area: z.number().optional(),
    length: z.number().optional(),
    /** Planar faces: outward normal. */
    normal: Vec3Schema.optional(),
    /** Cylinders, cones, circles: axis direction. Lines: direction. */
    axis: Vec3Schema.optional(),
    radius: z.number().optional(),
    /** Cylindrical faces: true for holes (surface curves away from the material). */
    concave: z.boolean().optional(),
    /** Neighbouring faces, e.g. "4 faces (4 plane)". */
    adjacent: z.string().optional(),
    /** Python that selects this entity in query, e.g. parts["Body"].faces().sort_by(Axis.Z)[-1]. */
    selector: z.string(),
});
export type EntityDescriptor = z.infer<typeof EntityDescriptorSchema>;

export const EntityMatchSchema = z.object({
    /** same: unchanged · changed: found, but moved or resized · missing: no plausible match. */
    status: z.enum(["same", "changed", "missing"]),
    current: EntityDescriptorSchema.nullable(),
    /** What changed, e.g. "moved +2 mm in Z; area 2400 → 2640 mm²". */
    note: z.string(),
    /** Another entity matched almost as well. */
    ambiguous: z.boolean(),
});
export type EntityMatch = z.infer<typeof EntityMatchSchema>;

/** Perspective camera of the view a link was made from. */
export const CameraSpecSchema = z.object({ position: Vec3Schema, target: Vec3Schema, up: Vec3Schema, fov: z.number().min(1).max(170) });
export type CameraSpec = z.infer<typeof CameraSpecSchema>;

/** An immutable pointer to geometry, served at /l/<id>. */
export const LinkRecordSchema = z.object({
    id: z.string(),
    url: z.string(),
    projectId: z.string(),
    projectName: z.string(),
    /** The version the link was made on. */
    seq: z.number().int(),
    createdAt: z.string(),
    label: z.string(),
    entities: z.array(EntityDescriptorSchema),
    camera: CameraSpecSchema.nullable(),
});
export type LinkRecord = z.infer<typeof LinkRecordSchema>;

export type BuildStatus = z.infer<typeof BuildStatusSchema>;

// ---------------------------------------------------------------------------
// Live events (server -> browser over WebSocket)
// ---------------------------------------------------------------------------

export type ServerEvent =
    | { type: "projects.changed" }
    /** The project is gone for this user: deleted, or no longer shared with them. */
    | { type: "project.removed"; projectId: string }
    | { type: "files.changed"; projectId: string; path: string; by: "agent" | "user" }
    | { type: "build.started"; projectId: string }
    | { type: "build.finished"; projectId: string; ok: boolean; version: number | null; error: BuildError | null }
    /** An agent's tool call; `by` is the person whose agent it is. */
    | { type: "activity"; projectId: string | null; tool: string; detail: string; at: string; by: Person }
    /** The user's default printer and material, for new projects. */
    | { type: "profile.changed"; profile: PrinterProfile }
    /** Edit lock or other project state changed; refetch the project. */
    | { type: "project.changed"; projectId: string };

// ---------------------------------------------------------------------------
// Browser API replies (the server declares them as response schemas; the web app reads their types)
// ---------------------------------------------------------------------------

export const SIGN_IN_PROVIDERS = ["github", "google"] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

/**
 * GET /api/config: how this server is set up, for the app: where agents connect, how people sign in, and whether it
 * shows the public site. `signIn.required` false: nobody signs in (the built-in local user); `email`: email and password
 * work, sign-up included; `providers`: social sign-in on offer. `site` false: / opens the projects. `analytics` null: the
 * public site counts no visits and loads no script for it.
 */
export const ServerConfigSchema = z.object({
    mcpUrl: z.string(),
    site: z.boolean(),
    analytics: z.object({ scriptUrl: z.string(), websiteId: z.string(), scriptIntegrity: z.string().nullable() }).nullable(),
    signIn: z.object({ required: z.boolean(), email: z.boolean(), providers: z.array(z.enum(SIGN_IN_PROVIDERS)) }),
});
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

/**
 * GET /api/limits: what the caller may use and what they keep. `limits` is null where nothing limits them; in it, `0`
 * means no limit of that kind. `canRequest`: they can ask for higher ones.
 */
export const LimitStateSchema = z.object({
    limits: z
        .object({
            projects: z.number(),
            /** Builds that save a version, started within `buildMinutes`. */
            builds: z.number(),
            buildMinutes: z.number(),
            storageMb: z.number(),
            /** Projects building at the same time. */
            sandboxes: z.number(),
        })
        .nullable(),
    used: z.object({ projects: z.number(), storageMb: z.number() }),
    canRequest: z.boolean(),
});
export type LimitState = z.infer<typeof LimitStateSchema>;

/** GET /api/profile: the caller's default printer and material, which new projects start with, and what can be picked. */
export const ProfileStateSchema = z.object({ profile: PrinterProfileSchema, printers: z.array(PrinterSchema), materials: z.array(MaterialSchema) });
export type ProfileState = z.infer<typeof ProfileStateSchema>;

export const ProfileReplySchema = z.object({ profile: PrinterProfileSchema });
export type ProfileReply = z.infer<typeof ProfileReplySchema>;

/**
 * A human change that builds (slider release, code save, revert). The change is saved either way; `ok` says whether the
 * build succeeded (`error` says why not), `version` is the version it made or kept.
 */
export const BuildReplySchema = z.object({
    ok: z.boolean(),
    version: z.number().int().nullable(),
    /** Nothing changed, so no new version. */
    unchanged: z.boolean().optional(),
    error: BuildErrorSchema.nullable(),
});
export type BuildReply = z.infer<typeof BuildReplySchema>;

/** A build with parameter overrides that saves nothing, for a slider being dragged. `ok`: the build succeeded. */
export const PreviewReplySchema = z.object({
    ok: z.boolean(),
    mesh: MeshPayloadSchema.nullable(),
    parts: z.array(PartSummarySchema),
    error: BuildErrorSchema.nullable(),
    durationMs: z.number(),
});
export type PreviewReply = z.infer<typeof PreviewReplySchema>;

/** POST …/exports: a file, behind a link that works without a session for a day (the slicer downloads it). */
export const ExportReplySchema = z.object({
    url: z.string(),
    name: z.string(),
    bytes: z.number().int(),
    version: z.number().int(),
    plate: z.number().int().nullable(),
    plates: z.number().int(),
    parts: z.array(z.string()),
    /** Parts a plate export leaves off: they don't fit the build volume of the printer the version was built for. */
    tooBig: z.array(z.string()),
});
export type ExportReply = z.infer<typeof ExportReplySchema>;

/** What a plate takes to print, as a slicer in the worker works it out, or why there is no telling. */
export const PrintEstimateSchema = z.union([
    z.object({ seconds: z.number().nonnegative(), grams: z.number().nonnegative() }),
    z.object({
        /** No slicer on this server, no preset for the material, over the limits on time and memory, or the slicer refused. */
        none: z.enum(["unavailable", "material", "complex", "failed"]),
        /** The slicer's own words, when it refused. */
        message: z.string().max(200).optional(),
    }),
]);
export type PrintEstimate = z.infer<typeof PrintEstimateSchema>;

/** …/estimates: null while there is none; pending while it's being worked out. */
export const EstimateReplySchema = z.object({ estimate: PrintEstimateSchema.nullable(), pending: z.boolean() });
export type EstimateReply = z.infer<typeof EstimateReplySchema>;

/** Rounded to what an estimate can tell: "45 min", "3 h 5 min". */
export function formatPrintTime(seconds: number): string {
    const step = seconds < 3600 ? 1 : 5;
    const minutes = Math.max(1, Math.round(seconds / 60 / step) * step);
    const h = Math.floor(minutes / 60);
    const min = minutes % 60;
    return [h ? `${h} h` : "", min ? `${min} min` : ""].filter(Boolean).join(" ");
}

export function formatFilament(grams: number): string {
    return `${grams < 10 ? Math.round(grams * 10) / 10 : Math.round(grams)} g`;
}

/** Why there is no estimate, in a sentence. */
export function noEstimate(e: Extract<PrintEstimate, { none: string }>, material: string): string {
    if (e.none === "unavailable") return "This server has no slicer to estimate with.";
    if (e.none === "material") return `The slicer has no preset for ${material} on this printer.`;
    if (e.none === "complex") return "This plate is too complex to estimate here. Your slicer can tell.";
    return `The slicer couldn't slice this plate${e.message ? `: ${e.message}` : "."}`;
}

/**
 * The link that opens a downloadable 3MF in Bambu Studio, which fetches it itself (asking first whether to trust a site
 * it doesn't know). macOS registers its own scheme; Windows and Linux take the file as a query.
 */
export function bambuStudioLink(fileUrl: string, platform: "macos" | "other"): string {
    const file = encodeURIComponent(fileUrl);
    return platform === "macos" ? `bambustudioopen://${file}` : `bambustudio://open?file=${file}`;
}

export const DescribeReplySchema = z.object({ entities: z.array(EntityDescriptorSchema) });
export type DescribeReply = z.infer<typeof DescribeReplySchema>;

export const PROBLEM_CODES = ["bad_request", "invalid_request", "sign_in_required", "forbidden", "not_found", "conflict", "limited", "internal"] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

/**
 * Every error the browser API answers, as RFC 9457 problem details (application/problem+json). `detail` is the message to
 * show, `code` what went wrong for a program. A 409 carries the file as it is now.
 */
export const ProblemSchema = z.object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    code: z.enum(PROBLEM_CODES),
    conflict: z.object({ path: z.string(), current: z.string() }).optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function decodeFloat32(b64: string): Float32Array {
    const bytes = base64ToBytes(b64);
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

export function decodeUint32(b64: string): Uint32Array {
    const bytes = base64ToBytes(b64);
    return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function base64ToBytes(b64: string): Uint8Array {
    if (b64.length === 0) return new Uint8Array(0);
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
}
export * from "./comparison.ts";

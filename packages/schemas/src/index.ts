// Shared types and schemas for the Partsmith server, web app and scene package.
import { z } from "zod";

// ---------------------------------------------------------------------------
// Geometry payloads (produced by the Python worker, rendered by @partsmith/scene)
// ---------------------------------------------------------------------------

/** Base64-encoded little-endian typed array buffers keep payloads compact in JSON. */
export const PartMeshSchema = z.object({
  name: z.string(),
  color: z.string().nullable(),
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
});
export type PartMesh = z.infer<typeof PartMeshSchema>;

export const MeshPayloadSchema = z.object({
  parts: z.array(PartMeshSchema),
  bbox: z.object({ min: z.tuple([z.number(), z.number(), z.number()]), max: z.tuple([z.number(), z.number(), z.number()]) }).nullable(),
});
export type MeshPayload = z.infer<typeof MeshPayloadSchema>;

// ---------------------------------------------------------------------------
// Build results
// ---------------------------------------------------------------------------

export const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

export const PartSummarySchema = z.object({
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
  /** Downward-facing area steeper than the profile's overhang limit, mm². */
  overhangArea: z.number().optional(),
  /** Thinnest wall found by ray sampling, mm (null when not measured). */
  thinnestWall: z.number().nullable().optional(),
});
export type PartSummary = z.infer<typeof PartSummarySchema>;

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

export const WorkerBuildResultSchema = z.object({
  ok: z.boolean(),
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
// Projects and versions
// ---------------------------------------------------------------------------

export type ProjectSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  latestVersion: number | null;
};

export type VersionSummary = {
  projectId: string;
  seq: number;
  author: "agent" | "user";
  summary: string;
  createdAt: string;
  parts: PartSummary[];
  params: Param[];
  warnings: string[];
  /** "printer/material" the version was built for, e.g. "bambu-p1s/pla". */
  profileKey: string | null;
};

export type ProjectDetail = ProjectSummary & {
  files: Record<string, string>;
  versions: VersionSummary[];
};

export type BuildStatus = { state: "idle" } | { state: "building"; startedAt: string } | { state: "failed"; error: BuildError; at: string };

// ---------------------------------------------------------------------------
// Live events (server -> browser over WebSocket)
// ---------------------------------------------------------------------------

export type ServerEvent =
  | { type: "hello"; focusedProjectId: string | null }
  | { type: "projects.changed" }
  | { type: "project.focused"; projectId: string }
  | { type: "files.changed"; projectId: string; path: string; by: "agent" | "user" }
  | { type: "build.started"; projectId: string }
  | { type: "build.finished"; projectId: string; ok: boolean; version: number | null; error: BuildError | null }
  | { type: "activity"; projectId: string | null; tool: string; detail: string; at: string }
  | { type: "profile.changed"; profile: PrinterProfile };

// ---------------------------------------------------------------------------
// Printer profiles
// ---------------------------------------------------------------------------

export type FitKind = "press" | "snug" | "sliding" | "loose";

export type Printer = {
  id: string;
  name: string;
  buildVolume: [number, number, number];
};

export type Material = {
  id: string;
  name: string;
  /** Clearance per side, in mm, between mating printed parts. */
  clearances: Record<FitKind, number>;
};

/** The active combination of printer, nozzle and material, sent to the worker with every build. */
export type PrinterProfile = {
  printer: Printer;
  material: Material;
  nozzle: number;
  layerHeight: number;
  /** Walls thinner than this get a warning (2 extrusion lines). */
  minWall: number;
  /** Overhangs steeper than this, measured from vertical, get a warning. */
  maxOverhangDeg: number;
};

export const PRINTERS: Printer[] = [
  { id: "bambu-a1-mini", name: "Bambu Lab A1 mini", buildVolume: [180, 180, 180] },
  { id: "bambu-a1", name: "Bambu Lab A1", buildVolume: [256, 256, 256] },
  { id: "bambu-p1s", name: "Bambu Lab P1S / P1P", buildVolume: [256, 256, 256] },
  { id: "bambu-x1c", name: "Bambu Lab X1 Carbon", buildVolume: [256, 256, 256] },
  { id: "bambu-h2d", name: "Bambu Lab H2D (single nozzle)", buildVolume: [325, 320, 325] },
];

// Starting points for a well-tuned Bambu printer. Calibrate with test coupons and adjust.
export const MATERIALS: Material[] = [
  { id: "pla", name: "PLA", clearances: { press: 0.1, snug: 0.15, sliding: 0.2, loose: 0.3 } },
  { id: "petg", name: "PETG", clearances: { press: 0.15, snug: 0.2, sliding: 0.25, loose: 0.35 } },
  { id: "abs", name: "ABS / ASA", clearances: { press: 0.15, snug: 0.2, sliding: 0.25, loose: 0.35 } },
  { id: "tpu", name: "TPU", clearances: { press: 0.0, snug: 0.1, sliding: 0.25, loose: 0.4 } },
];

export function makeProfile(printerId: string, materialId: string, nozzle = 0.4): PrinterProfile {
  const printer = PRINTERS.find((p) => p.id === printerId) ?? PRINTERS[2]!;
  const material = MATERIALS.find((m) => m.id === materialId) ?? MATERIALS[0]!;
  return {
    printer,
    material,
    nozzle,
    layerHeight: Math.round(nozzle * 0.5 * 100) / 100,
    minWall: Math.round(nozzle * 2 * 100) / 100,
    maxOverhangDeg: 45,
  };
}

export const DEFAULT_PROFILE: PrinterProfile = makeProfile("bambu-p1s", "pla");

export function profileKey(p: PrinterProfile): string {
  return `${p.printer.id}/${p.material.id}/${p.nozzle}`;
}

export function describeProfile(p: PrinterProfile): string {
  const c = p.material.clearances;
  return [
    `Printer: ${p.printer.name}, build volume ${p.printer.buildVolume.join(" × ")} mm, ${p.nozzle} mm nozzle, ${p.layerHeight} mm layers`,
    `Material: ${p.material.name}`,
    `Clearance per side: press ${c.press} mm, snug ${c.snug} mm, sliding ${c.sliding} mm, loose ${c.loose} mm (use clearance("sliding") etc. in model code)`,
    `Checks: walls under ${p.minWall} mm and overhangs steeper than ${p.maxOverhangDeg}° from vertical are flagged`,
  ].join("\n");
}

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

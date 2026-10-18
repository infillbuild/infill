import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  MATERIALS,
  PRINTERS,
  makeProfile,
  profileKey,
  type BuildError,
  type PrinterProfile,
  type ProjectDetail,
  type ProjectSummary,
  type WorkerBuildResult,
} from "@partsmith/schemas";
import { config } from "./config.ts";
import { events } from "./events.ts";
import { GeometryWorker, WorkerError } from "./geometry.ts";
import { Store, type VersionRecord } from "./store.ts";
import { STARTER_MODEL } from "./templates.ts";

export class UserFacingError extends Error {}

export type BuildOutcome = {
  result: WorkerBuildResult;
  /** The saved version, or null when the build failed or nothing changed. */
  version: VersionRecord | null;
  unchanged: boolean;
};

type Author = "agent" | "user";

const MAX_UNDO = 50;

/**
 * The workspace service: the one place that reads and writes projects.
 * MCP tools and the browser API are both thin layers on top of this.
 */
export class Workspace {
  private undo = new Map<string, string[]>();
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    readonly store: Store,
    readonly geometry: GeometryWorker,
  ) {}

  // -- projects -------------------------------------------------------------

  listProjects(): ProjectSummary[] {
    return this.store.listProjects();
  }

  /** Accepts a project id or an exact (case-insensitive) name. */
  resolveProject(ref: string): ProjectSummary {
    const byId = this.store.getProject(ref);
    if (byId) return byId;
    const matches = this.store.listProjects().filter((p) => p.name.toLowerCase() === ref.toLowerCase());
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) throw new UserFacingError(`Several projects are named "${ref}". Use the id: ${matches.map((m) => m.id).join(", ")}`);
    throw new UserFacingError(`No project "${ref}". Use list_projects to see what exists.`);
  }

  createProject(name: string, model?: string): ProjectSummary {
    const trimmed = name.trim();
    if (!trimmed) throw new UserFacingError("Project name must not be empty.");
    const id = `${slugify(trimmed)}-${randomBytes(2).toString("hex")}`;
    const project = this.store.createProject(id, trimmed);
    this.store.putFile(id, "model.py", model ?? STARTER_MODEL);
    events.emit({ type: "projects.changed" });
    return project;
  }

  detail(projectId: string): ProjectDetail {
    const project = this.store.getProject(projectId);
    if (!project) throw new UserFacingError(`No project "${projectId}".`);
    const versions = this.store.listVersions(projectId).map(({ files: _f, overrides: _o, profile: _p, ...v }) => v);
    return { ...project, files: this.store.getFiles(projectId), versions };
  }

  focus(projectId: string): void {
    this.store.setState("focusedProject", projectId);
    events.emit({ type: "project.focused", projectId });
  }

  focusedProject(): string | null {
    return this.store.getState("focusedProject");
  }

  // -- printer profile --------------------------------------------------------

  profile(): PrinterProfile {
    return makeProfile(this.store.getState("printer") ?? "bambu-p1s", this.store.getState("material") ?? "pla");
  }

  setProfile(printerId: string, materialId: string): PrinterProfile {
    if (!PRINTERS.some((p) => p.id === printerId)) throw new UserFacingError(`Unknown printer "${printerId}".`);
    if (!MATERIALS.some((m) => m.id === materialId)) throw new UserFacingError(`Unknown material "${materialId}".`);
    this.store.setState("printer", printerId);
    this.store.setState("material", materialId);
    const profile = this.profile();
    events.emit({ type: "profile.changed", profile });
    return profile;
  }

  // -- files (text editor semantics) ----------------------------------------

  files(projectId: string): Record<string, string> {
    return this.store.getFiles(projectId);
  }

  readFile(projectId: string, filePath: string): string {
    const p = normalizePath(filePath);
    const files = this.store.getFiles(projectId);
    if (!(p in files)) throw new UserFacingError(`No file "${p}" in this project. Files: ${Object.keys(files).join(", ") || "(none)"}`);
    return files[p]!;
  }

  writeFile(projectId: string, filePath: string, content: string, by: Author): void {
    const p = normalizePath(filePath);
    const files = this.store.getFiles(projectId);
    if (p in files) this.pushUndo(projectId, p, files[p]!);
    this.store.putFile(projectId, p, content);
    events.emit({ type: "files.changed", projectId, path: p, by });
  }

  strReplace(projectId: string, filePath: string, oldStr: string, newStr: string, by: Author): { content: string; line: number } {
    const p = normalizePath(filePath);
    const content = this.readFile(projectId, p);
    if (oldStr.length === 0) throw new UserFacingError("old_str must not be empty.");
    const first = content.indexOf(oldStr);
    if (first === -1) {
      throw new UserFacingError(
        `No match for old_str in ${p}. It must match the file exactly, including whitespace and indentation. Use view to see the current text.`,
      );
    }
    const second = content.indexOf(oldStr, first + 1);
    if (second !== -1) {
      const lines = matchLines(content, oldStr);
      throw new UserFacingError(`old_str matches ${lines.length} places in ${p} (lines ${lines.join(", ")}). Include more surrounding text so it is unique.`);
    }
    const updated = content.slice(0, first) + newStr + content.slice(first + oldStr.length);
    this.writeFile(projectId, p, updated, by);
    return { content: updated, line: content.slice(0, first).split("\n").length };
  }

  insert(projectId: string, filePath: string, insertLine: number, text: string, by: Author): { content: string; line: number } {
    const p = normalizePath(filePath);
    const content = this.readFile(projectId, p);
    const lines = content.split("\n");
    if (insertLine < 0 || insertLine > lines.length) {
      throw new UserFacingError(`insert_line must be between 0 and ${lines.length} (the file has ${lines.length} lines).`);
    }
    lines.splice(insertLine, 0, ...text.split("\n"));
    const updated = lines.join("\n");
    this.writeFile(projectId, p, updated, by);
    return { content: updated, line: insertLine + 1 };
  }

  undoEdit(projectId: string, filePath: string, by: Author): string {
    const p = normalizePath(filePath);
    const stack = this.undo.get(`${projectId}:${p}`);
    const previous = stack?.pop();
    if (previous === undefined) throw new UserFacingError(`No edits to undo for ${p}.`);
    this.store.putFile(projectId, p, previous);
    events.emit({ type: "files.changed", projectId, path: p, by });
    return previous;
  }

  private pushUndo(projectId: string, p: string, content: string): void {
    const key = `${projectId}:${p}`;
    const stack = this.undo.get(key) ?? [];
    stack.push(content);
    if (stack.length > MAX_UNDO) stack.shift();
    this.undo.set(key, stack);
  }

  // -- builds and versions --------------------------------------------------

  build(projectId: string, summary: string, author: Author): Promise<BuildOutcome> {
    return this.withLock(projectId, async () => {
      const files = this.store.getFiles(projectId);
      const profile = this.profile();
      events.emit({ type: "build.started", projectId });
      let result: WorkerBuildResult;
      try {
        result = await this.geometry.build(files, {}, profile);
      } catch (err) {
        const error = workerFailure(err);
        events.emit({ type: "build.finished", projectId, ok: false, version: null, error });
        throw new UserFacingError(`${error.type}: ${error.message}`);
      }

      if (!result.ok || !result.mesh) {
        events.emit({ type: "build.finished", projectId, ok: false, version: null, error: result.error });
        return { result, version: null, unchanged: false };
      }

      const latest = this.store.getVersion(projectId, this.store.latestSeq(projectId));
      if (latest && sameFiles(latest.files, files) && latest.profileKey === profileKey(profile)) {
        events.emit({ type: "build.finished", projectId, ok: true, version: latest.seq, error: null });
        return { result, version: latest, unchanged: true };
      }

      const version = this.store.addVersion({
        projectId,
        author,
        summary: summary.trim() || "Update",
        files,
        overrides: {},
        parts: result.parts,
        params: result.params,
        warnings: result.warnings,
        profile,
        mesh: result.mesh,
      });
      events.emit({ type: "build.finished", projectId, ok: true, version: version.seq, error: null });
      events.emit({ type: "projects.changed" });
      return { result, version, unchanged: false };
    });
  }

  versions(projectId: string): VersionRecord[] {
    return this.store.listVersions(projectId);
  }

  version(projectId: string, seq?: number): VersionRecord {
    const s = seq ?? this.store.latestSeq(projectId);
    const v = s > 0 ? this.store.getVersion(projectId, s) : null;
    if (!v) throw new UserFacingError(seq ? `No version v${seq}.` : "This project has no successful build yet. Call build first.");
    return v;
  }

  async revert(projectId: string, seq: number, author: Author): Promise<BuildOutcome> {
    const v = this.version(projectId, seq);
    const current = this.store.getFiles(projectId);
    for (const [p, c] of Object.entries(current)) this.pushUndo(projectId, p, c);
    this.store.replaceFiles(projectId, v.files);
    for (const p of new Set([...Object.keys(current), ...Object.keys(v.files)])) {
      events.emit({ type: "files.changed", projectId, path: p, by: author });
    }
    return this.build(projectId, `Reverted to v${seq}`, author);
  }

  async export(projectId: string, format: "3mf" | "stl" | "step", seq?: number, parts?: string[]) {
    const v = this.version(projectId, seq);
    const project = this.store.getProject(projectId)!;
    const suffix = parts?.length ? `-${parts.map(slugify).join("+")}` : "";
    const outPath = path.join(config.exportDir, `${slugify(project.name)}-v${v.seq}${suffix}.${format}`);
    fs.mkdirSync(config.exportDir, { recursive: true });
    try {
      const out = await this.geometry.export(v.files, v.overrides, v.profile ?? this.profile(), format, outPath, parts);
      return { ...out, version: v.seq };
    } catch (err) {
      const e = workerFailure(err);
      throw new UserFacingError(`Export failed. ${e.type}: ${e.message}`);
    }
  }

  async openInSlicer(projectId: string, seq?: number, parts?: string[]) {
    const out = await this.export(projectId, "3mf", seq, parts);
    await new Promise<void>((resolve, reject) => {
      const child = spawn("open", ["-a", config.slicerApp, out.path], { stdio: "ignore" });
      child.on("error", (err) => reject(new UserFacingError(`Could not open ${config.slicerApp}: ${err.message}`)));
      child.on("exit", (code) =>
        code === 0 ? resolve() : reject(new UserFacingError(`Could not open ${config.slicerApp} (exit ${code}). Is it installed?`)),
      );
    });
    return out;
  }

  /** Run inspection code against a version's parts (default: latest). Returns text for the agent. */
  async query(projectId: string, code: string, seq?: number): Promise<string> {
    const v = this.version(projectId, seq);
    const working = this.store.getFiles(projectId);
    try {
      const out = await this.geometry.query(v.files, v.overrides, v.profile ?? this.profile(), code);
      const lines: string[] = [];
      if (!seq && !sameFiles(working, v.files)) lines.push(`(Ran against v${v.seq}. The working files have unbuilt edits; call build first to query them.)`);
      if (out.stdout.trim()) lines.push(out.stdout.trimEnd());
      if (out.result !== null) lines.push(out.result);
      if (lines.length === 0) lines.push("(no output: print values or end with an expression)");
      return lines.join("\n");
    } catch (err) {
      if (err instanceof WorkerError && err.detail && typeof err.detail === "object" && "query" in (err.detail as object)) {
        const q = (err.detail as { query: { traceback: string; stdout: string } }).query;
        throw new UserFacingError([q.stdout.trimEnd(), q.traceback.trim() || err.message].filter(Boolean).join("\n"));
      }
      const e = workerFailure(err);
      throw new UserFacingError(`${e.type}: ${e.message}`);
    }
  }

  meshJson(projectId: string, seq: number): string | null {
    return this.store.getMesh(projectId, seq);
  }

  private withLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(projectId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.locks.set(
      projectId,
      run.catch(() => undefined),
    );
    return run;
  }
}

// ---------------------------------------------------------------------------

export function numbered(content: string, from = 1, to?: number): string {
  const lines = content.split("\n");
  const end = Math.min(to ?? lines.length, lines.length);
  const width = String(end).length;
  const out: string[] = [];
  for (let i = Math.max(from, 1); i <= end; i++) out.push(`${String(i).padStart(width, " ")}\t${lines[i - 1]}`);
  return out.join("\n");
}

function normalizePath(p: string): string {
  const cleaned = p.trim().replace(/^\.?\/+/, "");
  if (!cleaned) throw new UserFacingError("path must not be empty.");
  if (cleaned.split("/").some((seg) => seg === ".." || seg === "")) throw new UserFacingError(`Invalid path "${p}".`);
  if (!/\.(py|md|txt|json)$/.test(cleaned)) throw new UserFacingError(`Unsupported file "${p}". Project files are .py (plus .md/.txt/.json notes).`);
  return cleaned;
}

function matchLines(content: string, needle: string): number[] {
  const out: number[] = [];
  let i = content.indexOf(needle);
  while (i !== -1) {
    out.push(content.slice(0, i).split("\n").length);
    i = content.indexOf(needle, i + 1);
  }
  return out;
}

function sameFiles(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a).sort();
  const bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((k, i) => k === bk[i] && a[k] === b[k]);
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "project"
  );
}

function workerFailure(err: unknown): BuildError {
  const message = err instanceof Error ? err.message : String(err);
  return { type: err instanceof WorkerError ? "WorkerError" : "Error", message, line: null, file: null, code: null, traceback: "" };
}

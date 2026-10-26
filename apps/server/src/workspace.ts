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
    type CameraSpec,
    type EditLock,
    type EntityDescriptor,
    type EntityMatch,
    type EntityRef,
    type LinkRecord,
    type PrinterProfile,
    type ProjectDetail,
    type ProjectListItem,
    type ProjectSummary,
    type WorkerBuildResult,
} from "@infill/schemas";
import { config } from "./config.ts";
import { changedRanges, compactDiff, diffLines } from "./diff.ts";
import { events } from "./events.ts";
import { GeometryWorker, WorkerError } from "./geometry.ts";
import { Store, type ChangeRecord, type StoredLink, type VersionRecord } from "./store.ts";
import { STARTER_MODEL } from "./templates.ts";
import type { User } from "./users.ts";

export class UserFacingError extends Error {}

/** The file changed since the browser loaded it. Carries the current text so the UI can offer a reload. */
export class ConflictError extends UserFacingError {
    constructor(
        message: string,
        readonly path: string,
        readonly current: string,
    ) {
        super(message);
    }
}

/** The agent is mid-change; the user has to take over first. */
export class LockedError extends UserFacingError {}

export type ResolvedLink = {
    link: LinkRecord;
    latest: VersionRecord;
    /** Per linked entity, where it is in the latest version (null when the link is on the latest version). */
    matches: EntityMatch[] | null;
};

export type BuildOutcome = {
    result: WorkerBuildResult;
    /** The saved version, or null when the build failed or nothing changed. */
    version: VersionRecord | null;
    unchanged: boolean;
};

type Author = "agent" | "user";

const MAX_UNDO = 50;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/**
 * The workspace service: the one place that reads and writes projects.
 * MCP tools and the browser API are both thin layers on top of this.
 *
 * Methods that act for someone take the user first. Methods that take only a project id expect a project the caller
 * has already resolved with resolveProject, which is the access check.
 */
export class Workspace {
    private undo = new Map<string, string[]>();
    private locks = new Map<string, Promise<unknown>>();

    constructor(
        readonly store: Store,
        readonly geometry: GeometryWorker,
    ) {}

    // -- projects -------------------------------------------------------------

    listProjects(user: User): ProjectSummary[] {
        return this.store.listProjects(user.id);
    }

    /** The user's projects with their latest build summarized, for the browser's project cards. */
    listProjectItems(user: User): ProjectListItem[] {
        const latest = this.store.latestBuilds(user.id);
        return this.store.listProjects(user.id).map((p) => ({ ...p, latest: latest.get(p.id) ?? null }));
    }

    /**
     * The access check: a project id or an exact (case-insensitive) name, among the projects the user may see. A project
     * that exists but isn't theirs gets the same answer as one that doesn't exist.
     */
    resolveProject(user: User, ref: string): ProjectSummary {
        const byId = this.store.getProject(ref);
        if (byId && this.canAccess(user, byId.id)) return byId;
        const matches = this.store.listProjects(user.id).filter((p) => p.name.toLowerCase() === ref.toLowerCase());
        if (matches.length === 1) return matches[0]!;
        if (matches.length > 1) throw new UserFacingError(`Several projects are named "${ref}". Use the id: ${matches.map((m) => m.id).join(", ")}`);
        throw new UserFacingError(`No project "${ref}". Use list_projects to see what exists.`);
    }

    /** Whether the user may see and change the project: its owner may. Sharing extends this. */
    private canAccess(user: User, projectId: string): boolean {
        return this.store.projectOwner(projectId) === user.id;
    }

    /** Who hears about changes to a project: its owner. */
    private audience(projectId: string): string[] {
        const owner = this.store.projectOwner(projectId);
        return owner ? [owner] : [];
    }

    /** An agent's tool call, for the History tab of whoever sees the project (or the caller's screen, without one). */
    activity(user: User, projectId: string | null, tool: string, detail: string): void {
        events.emit({ type: "activity", projectId, tool, detail, at: new Date().toISOString() }, projectId ? this.audience(projectId) : [user.id]);
    }

    createProject(user: User, name: string, model?: string): ProjectSummary {
        const trimmed = name.trim();
        if (!trimmed) throw new UserFacingError("Project name must not be empty.");
        // Ids are in every URL and link: long enough that they can't be guessed.
        const id = `${slugify(trimmed)}-${randomId(10)}`;
        const project = this.store.createProject(id, user.id, trimmed);
        this.store.putFile(id, "model.py", model ?? STARTER_MODEL);
        events.emit({ type: "projects.changed" }, [user.id]);
        return project;
    }

    detail(projectId: string): ProjectDetail {
        const project = this.store.getProject(projectId);
        if (!project) throw new UserFacingError(`No project "${projectId}".`);
        const versions = this.store.listVersions(projectId).map(({ files: _f, overrides: _o, profile: _p, ...v }) => v);
        return { ...project, files: this.store.getFiles(projectId), versions, editLock: this.editLock(projectId) };
    }

    /** The user renames a project. The agent hears about it in since_last; the id (and so every URL) stays. */
    renameProject(user: User, projectId: string, name: string): ProjectSummary {
        const project = this.store.getProject(projectId);
        if (!project) throw new UserFacingError(`No project "${projectId}".`);
        if (name === project.name) return project;
        this.store.renameProject(projectId, name);
        this.store.addChange(projectId, user.id, "rename", `renamed the project from "${project.name}" to "${name}"`);
        const to = this.audience(projectId);
        events.emit({ type: "projects.changed" }, to);
        events.emit({ type: "project.changed", projectId }, to);
        return this.store.getProject(projectId)!;
    }

    /**
     * Permanently delete a project with all its versions and links. Exported files are kept.
     * Only the browser can do this: agents deliberately get no delete tool.
     */
    deleteProject(projectId: string): Promise<ProjectSummary> {
        // Wait for an in-flight build of this project, so it can't write a version after the delete.
        return this.withLock(projectId, async () => {
            const project = this.store.getProject(projectId);
            if (!project) throw new UserFacingError(`No project "${projectId}".`);
            const to = this.audience(projectId);
            this.store.deleteProject(projectId);
            for (const key of [...this.undo.keys()]) if (key.startsWith(`${projectId}:`)) this.undo.delete(key);
            events.emit({ type: "project.deleted", projectId }, to);
            events.emit({ type: "projects.changed" }, to);
            return project;
        });
    }

    // -- printer profile --------------------------------------------------------

    /** The printer and material the user picked; builds and checks for them use it. */
    profile(user: User): PrinterProfile {
        const settings = this.store.getSettings(user.id);
        return makeProfile(settings?.printer ?? "bambu-p1s", settings?.material ?? "pla");
    }

    setProfile(user: User, printerId: string, materialId: string): PrinterProfile {
        if (!PRINTERS.some((p) => p.id === printerId)) throw new UserFacingError(`Unknown printer "${printerId}".`);
        if (!MATERIALS.some((m) => m.id === materialId)) throw new UserFacingError(`Unknown material "${materialId}".`);
        const before = this.profile(user);
        this.store.setSettings(user.id, { printer: printerId, material: materialId });
        const profile = this.profile(user);
        if (profileKey(before) !== profileKey(profile)) {
            const c = profile.material.clearances;
            this.store.addChange(
                null,
                user.id,
                "profile",
                `changed the printer profile to ${profile.printer.name} · ${profile.material.name} (clearance per side: press ${c.press}, snug ${c.snug}, sliding ${c.sliding}, loose ${c.loose} mm; build volume ${profile.printer.buildVolume.join(" × ")} mm). The next build uses it.`,
            );
        }
        events.emit({ type: "profile.changed", profile }, [user.id]);
        return profile;
    }

    /**
     * After the user picks another printer or material in the browser: rebuild the open project, so its plates and
     * clearances match what is selected. Skipped while the agent has unbuilt edits (its next build uses the profile).
     */
    rebuildForProfile(user: User, projectId: string): Promise<BuildOutcome | null> {
        return this.withLock(projectId, async () => {
            if (!this.store.getProject(projectId) || !this.store.latestSeq(projectId) || this.editLock(projectId)) return null;
            const p = this.profile(user);
            const outcome = await this.buildNow(user, projectId, `Rebuilt for ${p.printer.name} · ${p.material.name}`, "user");
            if (!outcome.unchanged)
                this.recordHumanBuild(user, projectId, "profile", `rebuilt the project for ${p.printer.name} · ${p.material.name}`, outcome);
            return outcome;
        });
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

    writeFile(user: User, projectId: string, filePath: string, content: string, by: Author): void {
        const p = normalizePath(filePath);
        const files = this.store.getFiles(projectId);
        if (p in files) this.pushUndo(projectId, p, files[p]!);
        this.store.putFile(projectId, p, content);
        this.noteEdit(user, projectId, by);
        events.emit({ type: "files.changed", projectId, path: p, by }, this.audience(projectId));
    }

    strReplace(user: User, projectId: string, filePath: string, oldStr: string, newStr: string, by: Author): { content: string; line: number } {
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
            throw new UserFacingError(
                `old_str matches ${lines.length} places in ${p} (lines ${lines.join(", ")}). Include more surrounding text so it is unique.`,
            );
        }
        const updated = content.slice(0, first) + newStr + content.slice(first + oldStr.length);
        this.writeFile(user, projectId, p, updated, by);
        return { content: updated, line: content.slice(0, first).split("\n").length };
    }

    insert(user: User, projectId: string, filePath: string, insertLine: number, text: string, by: Author): { content: string; line: number } {
        const p = normalizePath(filePath);
        const content = this.readFile(projectId, p);
        const lines = content.split("\n");
        if (insertLine < 0 || insertLine > lines.length) {
            throw new UserFacingError(`insert_line must be between 0 and ${lines.length} (the file has ${lines.length} lines).`);
        }
        lines.splice(insertLine, 0, ...text.split("\n"));
        const updated = lines.join("\n");
        this.writeFile(user, projectId, p, updated, by);
        return { content: updated, line: insertLine + 1 };
    }

    undoEdit(user: User, projectId: string, filePath: string, by: Author): string {
        const p = normalizePath(filePath);
        const stack = this.undo.get(`${projectId}:${p}`);
        const previous = stack?.pop();
        if (previous === undefined) throw new UserFacingError(`No edits to undo for ${p}.`);
        this.store.putFile(projectId, p, previous);
        this.noteEdit(user, projectId, by);
        events.emit({ type: "files.changed", projectId, path: p, by }, this.audience(projectId));
        return previous;
    }

    private pushUndo(projectId: string, p: string, content: string): void {
        const key = `${projectId}:${p}`;
        const stack = this.undo.get(key) ?? [];
        stack.push(content);
        if (stack.length > MAX_UNDO) stack.shift();
        this.undo.set(key, stack);
    }

    // -- edit lock ----------------------------------------------------------------
    // The agent is "mid-change" while it has edits that are not built into a version yet. The browser
    // editor and sliders are read-only then, until the agent builds or the user takes over.

    editLock(projectId: string): EditLock | null {
        const last = this.store.lastEdit(projectId);
        if (!last || last.by !== "agent" || !this.hasUnbuiltEdits(projectId)) return null;
        return { by: "agent", since: last.at };
    }

    /** The user takes over editing from the agent. Its unbuilt edits stay in the files. */
    takeOver(user: User, projectId: string): void {
        if (!this.editLock(projectId)) return;
        const changed = this.unbuiltPaths(projectId);
        this.store.setLastEdit(projectId, "user", user.id);
        this.store.addChange(
            projectId,
            user.id,
            "takeover",
            `took over editing while you had unbuilt edits${changed.length ? ` (${changed.join(", ")})` : ""}. Your edits are still in the files, but the user may change or build them; view the files before editing again.`,
        );
        events.emit({ type: "project.changed", projectId }, this.audience(projectId));
    }

    /** Records who edited: the agent or a person, for which user. */
    private noteEdit(user: User, projectId: string, by: Author): void {
        const before = this.editLock(projectId);
        this.store.setLastEdit(projectId, by, user.id);
        if (Boolean(before) !== Boolean(this.editLock(projectId))) events.emit({ type: "project.changed", projectId }, this.audience(projectId));
    }

    private hasUnbuiltEdits(projectId: string): boolean {
        return this.unbuiltPaths(projectId).length > 0;
    }

    private unbuiltPaths(projectId: string): string[] {
        const latest = this.store.getVersion(projectId, this.store.latestSeq(projectId));
        const files = this.store.getFiles(projectId);
        const base = latest?.files ?? {};
        return [...new Set([...Object.keys(files), ...Object.keys(base)])].filter((p) => files[p] !== base[p]).sort();
    }

    private assertUnlocked(projectId: string): void {
        if (this.editLock(projectId)) throw new LockedError("The agent is in the middle of a change (it has unbuilt edits). Take over to edit anyway.");
    }

    // -- human changes: sliders, code edits, reverts ------------------------------

    /** A temporary build with parameter overrides, for live slider previews. Nothing is saved. */
    async preview(user: User, projectId: string, overrides: Record<string, unknown>): Promise<WorkerBuildResult> {
        const files = this.store.getFiles(projectId);
        try {
            return await this.geometry.build(files, overrides, this.profile(user), true);
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`${e.type}: ${e.message}`);
        }
    }

    /** Slider release: rewrite the param() default in the code and build a version authored by the user. */
    setParam(user: User, projectId: string, name: string, value: unknown): Promise<BuildOutcome & { old: unknown }> {
        return this.withLock(projectId, async () => {
            this.assertUnlocked(projectId);
            const files = this.store.getFiles(projectId);
            let edit;
            try {
                edit = await this.geometry.setParamDefault(files, name, value);
            } catch (err) {
                throw new UserFacingError(err instanceof Error ? err.message : String(err));
            }
            if (edit.content === files[edit.path]) {
                return { ...(await this.buildNow(user, projectId, `Set ${name} to ${edit.newText}`, "user")), old: edit.old };
            }
            this.writeFile(user, projectId, edit.path, edit.content, "user");
            const change = `${name} ${edit.oldText} → ${edit.newText}${this.paramUnit(projectId, name)}`;
            const outcome = await this.buildNow(user, projectId, `Set ${change}`, "user");
            this.recordHumanBuild(user, projectId, "param", `set param ${change} (${edit.path} line ${edit.line})`, outcome);
            return { ...outcome, old: edit.old };
        });
    }

    /**
     * Code saved in the browser. Each file carries the text the editor started from (base); if the file
     * changed since, the save is refused unless forced, so nobody's edits are silently lost.
     */
    saveFiles(user: User, projectId: string, edits: { path: string; content: string; base: string | null }[], force = false): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            this.assertUnlocked(projectId);
            const current = this.store.getFiles(projectId);
            const normalized = edits.map((e) => ({ ...e, path: normalizePath(e.path) }));
            // Check every file before writing any, so a conflict never leaves a half-applied save.
            for (const e of normalized) {
                const now = current[e.path] ?? null;
                if (!force && e.base !== null && now !== e.base) throw new ConflictError(`${e.path} changed while you were editing it.`, e.path, now ?? "");
            }
            const changes: string[] = [];
            const diffs: string[] = [];
            for (const e of normalized) {
                const p = e.path;
                const now = current[p] ?? null;
                if (now === e.content) continue;
                const hunks = diffLines(now ?? "", e.content);
                changes.push(now === null ? `created ${p}` : `edited ${p} ${changedRanges(hunks)}`);
                const d = now === null ? null : compactDiff(hunks);
                if (d) diffs.push(edits.length > 1 ? `${p}\n${d}` : d);
                this.writeFile(user, projectId, p, e.content, "user");
            }
            if (changes.length === 0) {
                const latest = this.store.getVersion(projectId, this.store.latestSeq(projectId));
                if (latest && !this.hasUnbuiltEdits(projectId)) {
                    return { result: emptyResult(latest), version: latest, unchanged: true };
                }
            }
            const summary = changes.length ? capitalize(changes.join(", ")) : "Rebuilt";
            const outcome = await this.buildNow(user, projectId, summary, "user");
            if (changes.length) this.recordHumanBuild(user, projectId, "code", changes.join(", "), outcome, diffs.join("\n"));
            return outcome;
        });
    }

    private recordHumanBuild(user: User, projectId: string, kind: ChangeRecord["kind"], what: string, outcome: BuildOutcome, detail = ""): void {
        let result: string;
        if (outcome.version && !outcome.unchanged) result = ` → v${outcome.version.seq}`;
        else if (outcome.version) result = ` (no geometry change, still v${outcome.version.seq})`;
        else {
            const e = outcome.result.error;
            result = `; the build FAILED${e ? ` (${e.type}: ${e.message}${e.line ? `, ${e.file ?? "model.py"} line ${e.line}` : ""})` : ""}, so no version was saved and the files contain the broken edit`;
        }
        this.store.addChange(projectId, user.id, kind, `${what}${result}${detail ? `:\n${detail}` : ""}`);
    }

    private paramUnit(projectId: string, name: string): string {
        const latest = this.store.getVersion(projectId, this.store.latestSeq(projectId));
        const unit = latest?.params.find((p) => p.name === name)?.unit;
        return unit ? ` ${unit}` : "";
    }

    /**
     * For since_last: what people changed in a project, plus the user's own printer changes, since the previous call on it
     * by an agent acting for this user; marks them as told. The cursor is per user and project, so it needs no
     * connection state. The first call starts from now.
     */
    catchUp(user: User, projectId: string): ChangeRecord[] {
        const seen = this.store.cursor(user.id, projectId);
        const changes = seen === null ? [] : this.store.changesSince(seen, projectId, user.id);
        this.store.setCursor(user.id, projectId, this.store.latestChangeId());
        return changes;
    }

    // -- links ----------------------------------------------------------------------

    async describe(user: User, projectId: string, seq: number, entities: EntityRef[]): Promise<EntityDescriptor[]> {
        const v = this.version(projectId, seq);
        try {
            return await this.geometry.describe(v.files, v.overrides, v.profile ?? this.profile(user), entities);
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Could not describe the selection: ${e.message}`);
        }
    }

    /** Store an immutable link to picked entities of a version. */
    async createLink(user: User, projectId: string, seq: number, entities: EntityRef[], camera: CameraSpec | null): Promise<LinkRecord> {
        if (entities.length === 0) throw new UserFacingError("Select at least one face, edge or vertex.");
        if (entities.length > 50) throw new UserFacingError("A link can hold at most 50 entities.");
        const descriptors = await this.describe(user, projectId, seq, entities);
        let id = randomId(6);
        while (this.store.getLink(id)) id = randomId(6);
        const stored: StoredLink = { id, projectId, seq, createdAt: new Date().toISOString(), label: linkLabel(descriptors), entities: descriptors, camera };
        this.store.addLink(stored);
        return this.toLinkRecord(stored);
    }

    /** A link on a project the user may see; any other link is answered as if it didn't exist. */
    link(user: User, id: string): LinkRecord {
        const stored = this.store.getLink(id);
        if (!stored || !this.canAccess(user, stored.projectId)) throw new UserFacingError(`No link "${id}". Links look like ${config.publicUrl}/l/k3f9x2.`);
        return this.toLinkRecord(stored);
    }

    /** A link plus where its entities are in the latest version, re-matched geometrically if the model changed. */
    async resolveLink(user: User, id: string): Promise<ResolvedLink> {
        const link = this.link(user, id);
        const latest = this.version(link.projectId);
        if (latest.seq === link.seq) return { link, latest, matches: null };
        try {
            const matches = await this.geometry.match(latest.files, latest.overrides, latest.profile ?? this.profile(user), link.entities);
            return { link, latest, matches };
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Could not find the linked entities in v${latest.seq}: ${e.message}`);
        }
    }

    private toLinkRecord(s: StoredLink): LinkRecord {
        const project = this.store.getProject(s.projectId);
        return { ...s, url: `${config.publicUrl}/l/${s.id}`, projectName: project?.name ?? s.projectId };
    }

    // -- builds and versions --------------------------------------------------

    build(user: User, projectId: string, summary: string, author: Author): Promise<BuildOutcome> {
        return this.withLock(projectId, () => {
            // A build queued behind a delete must not recreate the project's data.
            if (!this.store.getProject(projectId)) throw new UserFacingError(`No project "${projectId}". It may have been deleted.`);
            return this.buildNow(user, projectId, summary, author);
        });
    }

    /** Build the working files with the user's printer profile. Callers hold the project lock. */
    private async buildNow(user: User, projectId: string, summary: string, author: Author): Promise<BuildOutcome> {
        const files = this.store.getFiles(projectId);
        const profile = this.profile(user);
        const to = this.audience(projectId);
        events.emit({ type: "build.started", projectId }, to);
        let result: WorkerBuildResult;
        try {
            result = await this.geometry.build(files, {}, profile);
        } catch (err) {
            const error = workerFailure(err);
            events.emit({ type: "build.finished", projectId, ok: false, version: null, error }, to);
            throw new UserFacingError(`${error.type}: ${error.message}`);
        }

        if (!result.ok || !result.mesh) {
            events.emit({ type: "build.finished", projectId, ok: false, version: null, error: result.error }, to);
            return { result, version: null, unchanged: false };
        }

        const latest = this.store.getVersion(projectId, this.store.latestSeq(projectId));
        if (latest && sameFiles(latest.files, files) && latest.profileKey === profileKey(profile)) {
            events.emit({ type: "build.finished", projectId, ok: true, version: latest.seq, error: null }, to);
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
            problems: result.problems,
            notes: result.notes,
            assembly: result.assembly,
            instances: result.instances,
            joints: result.joints,
            plates: result.plates,
            profile,
            mesh: result.mesh,
        });
        events.emit({ type: "build.finished", projectId, ok: true, version: version.seq, error: null }, to);
        events.emit({ type: "projects.changed" }, to);
        return { result, version, unchanged: false };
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

    revert(user: User, projectId: string, seq: number, author: Author): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            if (author === "user") this.assertUnlocked(projectId);
            const v = this.version(projectId, seq);
            const current = this.store.getFiles(projectId);
            for (const [p, c] of Object.entries(current)) this.pushUndo(projectId, p, c);
            this.store.replaceFiles(projectId, v.files);
            this.noteEdit(user, projectId, author);
            const to = this.audience(projectId);
            for (const p of new Set([...Object.keys(current), ...Object.keys(v.files)])) {
                events.emit({ type: "files.changed", projectId, path: p, by: author }, to);
            }
            const outcome = await this.buildNow(user, projectId, `Reverted to v${seq}`, author);
            if (author === "user") this.recordHumanBuild(user, projectId, "revert", `reverted the files to v${seq}`, outcome);
            return outcome;
        });
    }

    /**
     * 3MF and STL hold one plate laid out for printing (default: plate 1); STEP holds the assembly as placed,
     * or one plate when plate is given. parts limits the export to one copy of each named part.
     */
    async export(user: User, projectId: string, format: "3mf" | "stl" | "step", seq?: number, parts?: string[], plate?: number) {
        const v = this.version(projectId, seq);
        const project = this.store.getProject(projectId)!;
        const plateCount = v.plates.length;
        const onPlate = format !== "step" || plate !== undefined;
        let suffix = parts?.length ? `-${parts.map(slugify).join("+")}` : "";
        if (onPlate && !parts?.length && plateCount > 1) suffix += `-plate${plate ?? 1}`;
        const outPath = path.join(config.exportDir, `${slugify(project.name)}-v${v.seq}${suffix}.${format}`);
        fs.mkdirSync(config.exportDir, { recursive: true });
        try {
            const out = await this.geometry.export(v.files, v.overrides, v.profile ?? this.profile(user), format, outPath, parts, plate);
            return { ...out, version: v.seq };
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Export failed. ${e.type}: ${e.message}`);
        }
    }

    async openInSlicer(user: User, projectId: string, seq?: number, parts?: string[], plate?: number) {
        const out = await this.export(user, projectId, "3mf", seq, parts, plate);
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
    async query(user: User, projectId: string, code: string, seq?: number): Promise<string> {
        const v = this.version(projectId, seq);
        const working = this.store.getFiles(projectId);
        try {
            const out = await this.geometry.query(v.files, v.overrides, v.profile ?? this.profile(user), code);
            const lines: string[] = [];
            if (!seq && !sameFiles(working, v.files))
                lines.push(`(Ran against v${v.seq}. The working files have unbuilt edits; call build first to query them.)`);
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

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Random lowercase letters and digits, without look-alikes (32 symbols: 5 bits each). */
function randomId(length: number): string {
    const bytes = randomBytes(length);
    return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

/** "Body · top face (planar, +Z, 60 × 40 mm)", or a count for several entities. */
function linkLabel(entities: EntityDescriptor[]): string {
    const parts = [...new Set(entities.map((e) => e.instance ?? e.part))];
    if (entities.length === 1) return `${entities[0]!.instance ?? entities[0]!.part} · ${entities[0]!.label}`;
    const counts = (["face", "edge", "vertex"] as const)
        .map((k) => [k, entities.filter((e) => e.kind === k).length] as const)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n} ${k === "vertex" ? (n === 1 ? "vertex" : "vertices") : n === 1 ? k : `${k}s`}`);
    return `${parts.join(", ")} · ${counts.join(", ")}`;
}

function emptyResult(v: VersionRecord): WorkerBuildResult {
    return {
        ok: true,
        parts: v.parts,
        params: v.params,
        warnings: v.warnings,
        problems: v.problems,
        notes: v.notes,
        assembly: v.assembly,
        instances: v.instances,
        joints: v.joints,
        plates: v.plates,
        stdout: "",
        error: null,
        mesh: null,
        durationMs: 0,
    };
}

function workerFailure(err: unknown): BuildError {
    const message = err instanceof Error ? err.message : String(err);
    return { type: err instanceof WorkerError ? "WorkerError" : "Error", message, line: null, file: null, code: null, traceback: "" };
}

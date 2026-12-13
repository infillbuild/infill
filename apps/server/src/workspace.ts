import { assess, helperFingerprint, helper, type Declaration, type Spec } from "./requirements.ts";
import { isDeepStrictEqual } from "node:util";
import {
    checkLabel,
    type RequirementAction,
    DEFAULT_PROFILE,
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
    MeshPayloadSchema,
    type MeshPayload,
    type PrinterProfile,
    type ProjectDetail,
    type ProjectListItem,
    type ProjectSummary,
    type WorkerBuildResult,
} from "@infill/schemas";
import { config } from "./config.ts";
import { changedRanges, compactDiff, diffLines } from "./diff.ts";
import { events } from "./events.ts";
import type { BlobStore } from "./blobs.ts";
import { Exports } from "./exports.ts";
import { newId } from "./ids.ts";
import { GeometryWorker, WorkerError } from "./geometry.ts";
import { Store, type ChangeRecord, type StoredLink, type VersionRecord } from "./store.ts";
import type { Author } from "./db.ts";
import { STARTER_MODEL } from "./templates.ts";
import type { User } from "./users.ts";

export class UserFacingError extends Error {}

/** What was asked for doesn't exist, or isn't the caller's (the answer is the same, so it reveals nothing). */
export class NotFoundError extends UserFacingError {}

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
export class RevisionConflictError extends UserFacingError {}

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

const MAX_UNDO = 50;

/**
 * The workspace service: the one place that reads and writes projects.
 * MCP tools and the browser API are both thin layers on top of this.
 *
 * Methods that act for someone take the user first. Methods that take only a project id expect a project the caller
 * has already resolved with resolveProject, which is the access check.
 *
 * Builds serialize per project. Acquire the file queue inside the build queue to apply
 * edits and capture the inputs together. Release it before running CAD so an agent
 * can read and edit the next revision. Never acquire the queues in reverse order.
 */
export class Workspace {
    private undo = new Map<string, string[]>();
    private fileLocks = new Map<string, Promise<unknown>>();
    private locks = new Map<string, Promise<unknown>>();

    readonly exports: Exports;

    constructor(
        readonly store: Store,
        readonly geometry: GeometryWorker,
        blobs: BlobStore,
    ) {
        this.exports = new Exports(blobs);
    }

    // -- projects -------------------------------------------------------------

    listProjects(user: User): Promise<ProjectSummary[]> {
        return this.store.listProjects(user.id);
    }

    /** The user's projects with their latest build summarized, for the browser's project cards. */
    async listProjectItems(user: User): Promise<ProjectListItem[]> {
        const [projects, latest] = await Promise.all([this.store.listProjects(user.id), this.store.latestBuilds(user.id)]);
        return projects.map((p) => ({ ...p, latest: latest.get(p.id) ?? null }));
    }

    /**
     * The access check: a project id or an exact (case-insensitive) name, among the projects the user may see. A project
     * that exists but isn't theirs gets the same answer as one that doesn't exist.
     */
    async resolveProject(user: User, ref: string): Promise<ProjectSummary> {
        const byId = await this.store.getProject(ref);
        if (byId && (await this.canAccess(user, byId.id))) return byId;
        const matches = (await this.store.listProjects(user.id)).filter((p) => p.name.toLowerCase() === ref.toLowerCase());
        if (matches.length === 1) return matches[0]!;
        if (matches.length > 1) throw new UserFacingError(`Several projects are named "${ref}". Use the id: ${matches.map((m) => m.id).join(", ")}`);
        throw new NotFoundError(`No project "${ref}". Use list_projects to see what exists.`);
    }

    /** Whether the user may see and change the project: its owner may. Sharing extends this. */
    private async canAccess(user: User, projectId: string): Promise<boolean> {
        return (await this.store.projectOwner(projectId)) === user.id;
    }

    /** Who hears about changes to a project: its owner. */
    private async audience(projectId: string): Promise<string[]> {
        const owner = await this.store.projectOwner(projectId);
        return owner ? [owner] : [];
    }

    /** An agent's tool call, for the History tab of whoever sees the project (or the caller's screen, without one). */
    async activity(user: User, projectId: string | null, tool: string, detail: string): Promise<void> {
        const to = projectId ? await this.audience(projectId) : [user.id];
        events.emit({ type: "activity", projectId, tool, detail, at: new Date().toISOString() }, to);
    }

    async createProject(user: User, name: string, model?: string, checks?: string): Promise<ProjectSummary> {
        const trimmed = name.trim();
        if (!trimmed) throw new UserFacingError("Project name must not be empty.");
        const id = newId();
        const { printer, material } = await this.defaultProfile(user);
        const project = await this.store.createProject(id, user.id, trimmed, { printer: printer.id, material: material.id });
        await this.store.putFile(id, "model.py", model ?? STARTER_MODEL);
        if (checks) await this.store.putFile(id, "checks.py", checks);
        events.emit({ type: "projects.changed" }, [user.id]);
        return project;
    }

    async detail(projectId: string): Promise<ProjectDetail> {
        const [project, files, editLock, printer, state, spec] = await Promise.all([
            this.store.getProject(projectId),
            this.files(projectId),
            this.editLock(projectId),
            this.store.projectPrinter(projectId),
            this.store.workingState(projectId),
            this.store.spec(projectId),
        ]);
        if (!project || !printer) throw new NotFoundError(`No project "${projectId}".`);
        const versions = project.latestVersion ? [await this.versionSummary(projectId, project.latestVersion)] : [];
        return {
            ...project,
            ...state,
            files,
            versions,
            requirements: assess(spec, project.latestVersion, versions[0], versions[0]?.requirements),
            editLock,
            profile: makeProfile(printer.printer, printer.material),
        };
    }

    async requirements(projectId: string, seq?: number) {
        if (seq !== undefined) {
            const v = await this.version(projectId, seq);
            return v.requirements ?? { revision: 0, seq, items: [] };
        }
        const [spec, version] = await Promise.all([this.store.spec(projectId), this.latestVersion(projectId)]);
        return assess(spec, version?.seq ?? null, version ?? undefined, version?.requirements);
    }

    // Definition edits write the same files as agents do. A stale source span
    // must never replace text from an intervening edit.
    editRequirements(user: User, projectId: string, revision: number, version: number | null, change: RequirementAction) {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                const spec = await this.store.spec(projectId);
                const latest = await this.latestVersion(projectId);
                if (spec.revision !== revision || (latest?.seq ?? null) !== version)
                    throw new RevisionConflictError("Checks or the model changed. Review the latest version.");
                const report = assess(spec, version, latest ?? undefined, latest?.requirements);
                const item = report.items.find((i) => i.id === change.id);
                if (change.id && !item) throw new NotFoundError("Check no longer exists.");
                const id = item?.id ?? newId();
                let text: string;
                let update: Record<string, string> | undefined;
                if (change.action === "review") {
                    if (!item || item.check.kind !== "manual" || change.seq !== version)
                        throw new UserFacingError("Review a manual check on the current version.");
                    if (change.verdict) spec.reviews[id] = { seq: change.seq, verdict: change.verdict };
                    else delete spec.reviews[id];
                    text = item.title + " · v" + version + " · " + (change.verdict ?? "review cleared");
                } else if (change.action === "confirm") {
                    if (!item?.fingerprint || item.execution?.status === "error") throw new UserFacingError("Resolve this check before confirming.");
                    spec.approvals[id] = { fingerprint: item.fingerprint, title: item.title, target: checkLabel(item.check) };
                    text = "Confirmed " + item.title;
                } else if (change.action === "remove" && item?.approval === "removed") {
                    delete spec.approvals[id];
                    delete spec.reviews[id];
                    text = "Accepted removal of " + item.title;
                } else {
                    await this.assertUnlocked(projectId);
                    if (latest && (await this.hasUnbuiltEdits(projectId))) throw new RevisionConflictError("Build the pending changes before editing checks.");
                    if (change.action === "save" && change.item.check.kind === "python")
                        throw new UserFacingError("Custom checks must be edited in their file.");
                    const files = await this.files(projectId);
                    const file = item?.source?.file ?? "checks.py";
                    let source = files[file] ?? "from infill import check\n";
                    const replacement =
                        change.action === "save" ? helper(change.item, id, item?.source?.expression?.startsWith("infill.") ? "infill.check" : "check") : "";
                    if (item?.source) {
                        const { expression, line } = item.source;
                        if (!expression) throw new UserFacingError("Your agent can change this custom check.");
                        const offset = source
                            .split("\n")
                            .slice(0, line - 1)
                            .reduce((n, l) => n + l.length + 1, 0);
                        if (!source.startsWith(expression, offset)) throw new RevisionConflictError("Check source changed. Rebuild before editing.");
                        source = source.slice(0, offset) + replacement + source.slice(offset + expression.length);
                    } else {
                        if (spec.items) {
                            for (const old of spec.items) if (old.id !== id) source += "\n" + helper(old, old.id) + "\n";
                            delete spec.items;
                        }
                        if (replacement) {
                            if (!/^from infill import check\s*$/m.test(source)) source += "\nfrom infill import check\n";
                            source += "\n" + replacement + "\n";
                        }
                    }
                    update = { [file]: source };
                    delete spec.reviews[id];
                    delete spec.approvals[id];
                    if (change.action === "save")
                        spec.approvals[id] = { title: change.item.title, fingerprint: helperFingerprint(change.item), target: checkLabel(change.item.check) };
                    text = change.action === "save" ? "Saved " + change.item.title : "Removed " + item?.title;
                }
                spec.revision++;
                await this.store.saveSpec(projectId, spec, { userId: user.id, text: text + ". See list_checks for current targets." }, update);
                if (update) this.clearUndo(projectId);
                events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
                return update ? this.capture(projectId) : null;
            });
            if (input) await this.buildNow(input, "Updated design checks", "user");
            return this.requirements(projectId);
        });
    }

    async versionSummary(projectId: string, seq: number) {
        const { files: _files, overrides: _overrides, geometryDigest: _digest, savedPlates: _plates, ...summary } = await this.version(projectId, seq);
        return summary;
    }

    private async requireRevision(projectId: string, expected: number, author: Author = "agent") {
        const { revision } = await this.store.workingState(projectId);
        if (revision === expected) return;
        if (author === "user") throw new RevisionConflictError("The project files changed. Review the latest files before trying again.");
        throw new UserFacingError(`Stale revision ${expected}. Current revision is ${revision}. Use view and reapply your edit to the current files.`);
    }

    /** The revision and file must describe the same read. */
    snapshot(projectId: string, path: string) {
        return this.withFiles(projectId, async () => {
            const { revision } = await this.store.workingState(projectId);
            const content = path === "/" || path === "." || !path ? Object.keys(await this.files(projectId)).join("\n") : await this.readFile(projectId, path);
            return { revision, content };
        });
    }

    /** The user renames a project. The agent hears about it in since_last; the id (and so every URL) stays. */
    async renameProject(user: User, projectId: string, name: string): Promise<ProjectSummary> {
        const project = await this.store.getProject(projectId);
        if (!project) throw new NotFoundError(`No project "${projectId}".`);
        if (name === project.name) return project;
        await this.store.renameProject(projectId, name);
        await this.store.addChange(projectId, user.id, "rename", `renamed the project from "${project.name}" to "${name}"`);
        const to = await this.audience(projectId);
        events.emit({ type: "projects.changed" }, to);
        events.emit({ type: "project.changed", projectId }, to);
        return (await this.store.getProject(projectId))!;
    }

    /**
     * Permanently delete a project with all its versions, links and exports.
     * Only the browser can do this: agents deliberately get no delete tool.
     */
    deleteProject(projectId: string): Promise<ProjectSummary> {
        // Wait for an in-flight build of this project, so it can't write a version after the delete.
        return this.withLock(projectId, () =>
            this.withFiles(projectId, async () => {
                const project = await this.store.getProject(projectId);
                if (!project) throw new NotFoundError(`No project "${projectId}".`);
                const to = await this.audience(projectId);
                await this.store.deleteProject(projectId);
                await this.exports.removeProject(projectId);
                this.geometry.discard(projectId);
                this.clearUndo(projectId);
                events.emit({ type: "project.deleted", projectId }, to);
                events.emit({ type: "projects.changed" }, to);
                return project;
            }),
        );
    }

    // -- printer profile --------------------------------------------------------

    /** The printer and material the project builds for; its builds and checks use them. */
    async projectProfile(projectId: string): Promise<PrinterProfile> {
        const printer = await this.store.projectPrinter(projectId);
        if (!printer) throw new NotFoundError(`No project "${projectId}".`);
        return makeProfile(printer.printer, printer.material);
    }

    /** The user's default printer and material, which their new projects start with. */
    async defaultProfile(user: User): Promise<PrinterProfile> {
        const printer = await this.store.defaultPrinter(user.id);
        return printer ? makeProfile(printer.printer, printer.material) : DEFAULT_PROFILE;
    }

    /** The user picks the printer and material their new projects start with. Existing projects keep theirs. */
    async setDefaultProfile(user: User, printerId: string, materialId: string): Promise<PrinterProfile> {
        assertKnown(printerId, materialId);
        await this.store.setDefaultPrinter(user.id, { printer: printerId, material: materialId });
        const profile = makeProfile(printerId, materialId);
        events.emit({ type: "profile.changed", profile }, [user.id]);
        return profile;
    }

    /**
     * The user picks another printer or material for a project. The agent hears about it in since_last; `changed` says
     * whether it was a change, after which the caller rebuilds the project (rebuildForProfile).
     */
    async setProjectProfile(user: User, projectId: string, printerId: string, materialId: string): Promise<{ profile: PrinterProfile; changed: boolean }> {
        return this.withFiles(projectId, async () => {
            assertKnown(printerId, materialId);
            const before = await this.projectProfile(projectId);
            const profile = makeProfile(printerId, materialId);
            if (profileKey(before) === profileKey(profile)) return { profile, changed: false };
            await this.store.setProjectPrinter(projectId, { printer: printerId, material: materialId });
            const c = profile.material.clearances;
            await this.store.addChange(
                projectId,
                user.id,
                "profile",
                `changed the printer profile to ${profile.printer.name} · ${profile.material.name} (clearance per side: press ${c.press}, snug ${c.snug}, sliding ${c.sliding}, loose ${c.loose} mm; build volume ${profile.printer.buildVolume.join(" × ")} mm). The next build uses it.`,
            );
            events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
            return { profile, changed: true };
        });
    }

    /**
     * After the user picks another printer or material for a project: rebuild it, so its plates and clearances match.
     * Skipped while the agent has unbuilt edits (its next build uses the profile).
     */
    rebuildForProfile(user: User, projectId: string): Promise<BuildOutcome | null> {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                if (!(await this.store.getProject(projectId)) || !(await this.store.latestSeq(projectId)) || (await this.editLock(projectId))) return null;
                return this.capture(projectId);
            });
            if (!input) return null;
            const p = input.profile;
            const outcome = await this.buildNow(input, `Rebuilt for ${p.printer.name} · ${p.material.name}`, "user");
            // The agent doesn't see this build's result, so it hears what the new printer broke (a part too big for its bed).
            const problems = outcome.version ? outcome.result.problems : [];
            const detail = problems.length ? `PROBLEMS:\n${problems.map((x) => `- ${x}`).join("\n")}` : "";
            if (!outcome.unchanged)
                await this.recordHumanBuild(user, projectId, "profile", `rebuilt the project for ${p.printer.name} · ${p.material.name}`, outcome, detail);
            return outcome;
        });
    }

    // -- files (text editor semantics) ----------------------------------------

    files(projectId: string): Promise<Record<string, string>> {
        return this.store.getFiles(projectId);
    }

    async readFile(projectId: string, filePath: string): Promise<string> {
        const p = normalizePath(filePath);
        const files = await this.store.getFiles(projectId);
        if (!(p in files)) throw new NotFoundError(`No file "${p}" in this project. Files: ${Object.keys(files).join(", ") || "(none)"}`);
        return files[p]!;
    }

    writeFile(user: User, projectId: string, filePath: string, content: string, by: Author, revision: number): Promise<void> {
        return this.withFiles(projectId, async () => {
            await this.requireRevision(projectId, revision);
            await this.writeFileNow(user, projectId, filePath, content, by);
        });
    }

    /** Callers hold the project mutation lock. */
    private async writeFileNow(user: User, projectId: string, filePath: string, content: string, by: Author): Promise<void> {
        const p = normalizePath(filePath);
        const files = await this.store.getFiles(projectId);
        await this.store.commitFiles(projectId, { [p]: content }, by, user.id);
        if (by === "user") this.clearUndo(projectId);
        else if (p in files) this.pushUndo(projectId, p, files[p]!);
        events.emit({ type: "files.changed", projectId, path: p, by }, await this.audience(projectId));
    }

    strReplace(
        user: User,
        projectId: string,
        filePath: string,
        oldStr: string,
        newStr: string,
        by: Author,
        revision: number,
    ): Promise<{ content: string; line: number }> {
        return this.withFiles(projectId, async () => {
            await this.requireRevision(projectId, revision);
            const p = normalizePath(filePath);
            const content = await this.readFile(projectId, p);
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
            await this.writeFileNow(user, projectId, p, updated, by);
            return { content: updated, line: content.slice(0, first).split("\n").length };
        });
    }

    insert(
        user: User,
        projectId: string,
        filePath: string,
        insertLine: number,
        text: string,
        by: Author,
        revision: number,
    ): Promise<{ content: string; line: number }> {
        return this.withFiles(projectId, async () => {
            await this.requireRevision(projectId, revision);
            const p = normalizePath(filePath);
            const content = await this.readFile(projectId, p);
            const lines = content.split("\n");
            if (insertLine < 0 || insertLine > lines.length) {
                throw new UserFacingError(`insert_line must be between 0 and ${lines.length} (the file has ${lines.length} lines).`);
            }
            lines.splice(insertLine, 0, ...text.split("\n"));
            const updated = lines.join("\n");
            await this.writeFileNow(user, projectId, p, updated, by);
            return { content: updated, line: insertLine + 1 };
        });
    }

    undoEdit(user: User, projectId: string, filePath: string, by: Author, revision: number): Promise<string> {
        return this.withFiles(projectId, async () => {
            await this.requireRevision(projectId, revision);
            const p = normalizePath(filePath);
            const stack = this.undo.get(`${projectId}:${p}`);
            const previous = stack?.at(-1);
            if (previous === undefined) throw new UserFacingError(`No edits to undo for ${p}.`);
            await this.store.commitFiles(projectId, { [p]: previous }, by, user.id);
            stack!.pop();
            events.emit({ type: "files.changed", projectId, path: p, by }, await this.audience(projectId));
            return previous;
        });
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

    async editLock(projectId: string): Promise<EditLock | null> {
        const last = await this.store.lastEdit(projectId);
        if (!last || last.by !== "agent" || !(await this.hasUnbuiltEdits(projectId))) return null;
        return { by: "agent", since: last.at };
    }

    /** The user takes over editing from the agent. Its unbuilt edits stay in the files. */
    async takeOver(user: User, projectId: string): Promise<void> {
        return this.withFiles(projectId, async () => {
            if (!(await this.editLock(projectId))) return;
            const changed = await this.unbuiltPaths(projectId);
            await this.store.setLastEdit(projectId, "user", user.id);
            this.clearUndo(projectId);
            await this.store.addChange(
                projectId,
                user.id,
                "takeover",
                `took over editing while you had unbuilt edits${changed.length ? ` (${changed.join(", ")})` : ""}. Your edits are still in the files, but the user may change or build them; view the files before editing again.`,
            );
            events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
        });
    }

    private clearUndo(projectId: string) {
        for (const key of this.undo.keys()) if (key.startsWith(projectId + ":")) this.undo.delete(key);
    }

    private async hasUnbuiltEdits(projectId: string): Promise<boolean> {
        return (await this.unbuiltPaths(projectId)).length > 0;
    }

    private async unbuiltPaths(projectId: string): Promise<string[]> {
        const [latest, files] = await Promise.all([this.latestVersion(projectId), this.store.getFiles(projectId)]);
        const base = latest?.files ?? {};
        return [...new Set([...Object.keys(files), ...Object.keys(base)])].filter((p) => files[p] !== base[p]).sort();
    }

    private async assertUnlocked(projectId: string): Promise<void> {
        if (await this.editLock(projectId)) throw new LockedError("The agent is in the middle of a change (it has unbuilt edits). Take over to edit anyway.");
    }

    // -- human changes: sliders, code edits, reverts ------------------------------

    /** A temporary build with parameter overrides, for live slider previews. Nothing is saved. */
    async preview(user: User, projectId: string, overrides: Record<string, unknown>): Promise<WorkerBuildResult> {
        const [files, profile] = await Promise.all([this.store.getFiles(projectId), this.projectProfile(projectId)]);
        try {
            return await this.geometry.build(projectId, files, overrides, profile, true);
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`${e.type}: ${e.message}`);
        }
    }

    /** Slider release: rewrite the param() default in the code and build a version authored by the user. */
    setParam(user: User, projectId: string, name: string, value: unknown): Promise<BuildOutcome & { old: unknown }> {
        return this.withLock(projectId, async () => {
            const { files, revision } = await this.withFiles(projectId, async () => {
                await this.assertUnlocked(projectId);
                return this.capture(projectId);
            });

            let edit;
            try {
                edit = await this.geometry.setParamDefault(projectId, files, name, value);
            } catch (err) {
                throw new UserFacingError(err instanceof Error ? err.message : String(err));
            }
            const changed = edit.content !== files[edit.path];
            const input = await this.withFiles(projectId, async () => {
                await this.requireRevision(projectId, revision, "user");
                await this.assertUnlocked(projectId);
                if (changed) await this.writeFileNow(user, projectId, edit.path, edit.content, "user");
                return this.capture(projectId);
            });
            if (!changed) return { ...(await this.buildNow(input, `Set ${name} to ${edit.newText}`, "user")), old: edit.old };
            const change = `${name} ${edit.oldText} → ${edit.newText}${await this.paramUnit(projectId, name)}`;
            const outcome = await this.buildNow(input, `Set ${change}`, "user");
            await this.recordHumanBuild(user, projectId, "param", `set param ${change} (${edit.path} line ${edit.line})`, outcome);
            return { ...outcome, old: edit.old };
        });
    }

    /**
     * Code saved in the browser. Each file carries the text the editor started from (base); if the file
     * changed since, the save is refused unless forced, so nobody's edits are silently lost.
     */
    saveFiles(user: User, projectId: string, edits: { path: string; content: string; base: string | null }[], force = false): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            const {
                input,
                changes: editsMade,
                diffs: editDiffs,
            } = await this.withFiles(projectId, async () => {
                await this.assertUnlocked(projectId);
                const normalized = edits.map((e) => ({ ...e, path: normalizePath(e.path) }));
                if (new Set(normalized.map((e) => e.path)).size !== normalized.length) throw new UserFacingError("Each file may appear only once per save.");
                const changes: string[] = [];
                const diffs: string[] = [];
                const pending: Record<string, string> = {};
                const current = await this.store.getFiles(projectId);
                // Check every file before writing any, so a conflict never leaves a half-applied save.
                for (const e of normalized) {
                    const now = current[e.path] ?? null;
                    if (!force && now !== e.base) throw new ConflictError(`${e.path} changed while you were editing it.`, e.path, now ?? "");
                }
                for (const e of normalized) {
                    const p = e.path;
                    const now = current[p] ?? null;
                    if (now === e.content) continue;
                    const hunks = diffLines(now ?? "", e.content);
                    changes.push(now === null ? `created ${p}` : `edited ${p} ${changedRanges(hunks)}`);
                    const d = now === null ? null : compactDiff(hunks);
                    if (d) diffs.push(edits.length > 1 ? `${p}\n${d}` : d);
                    pending[p] = e.content;
                }
                if (changes.length) {
                    await this.store.commitFiles(projectId, pending, "user", user.id);
                    this.clearUndo(projectId);
                    events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
                }
                return { input: await this.capture(projectId), changes, diffs };
            });
            const summary = editsMade.length ? capitalize(editsMade.join(", ")) : "Rebuilt";
            const outcome = await this.buildNow(input, summary, "user");
            if (editsMade.length) await this.recordHumanBuild(user, projectId, "code", editsMade.join(", "), outcome, editDiffs.join("\n"));
            return outcome;
        });
    }

    private async recordHumanBuild(user: User, projectId: string, kind: ChangeRecord["kind"], what: string, outcome: BuildOutcome, detail = ""): Promise<void> {
        let result: string;
        if (outcome.version && !outcome.unchanged) result = ` → v${outcome.version.seq}`;
        else if (outcome.version) result = ` (no geometry change, still v${outcome.version.seq})`;
        else {
            const e = outcome.result.error;
            result = `; the build FAILED${e ? ` (${e.type}: ${e.message}${e.line ? `, ${e.file ?? "model.py"} line ${e.line}` : ""})` : ""}, so no version was saved and the files contain the broken edit`;
        }
        await this.store.addChange(projectId, user.id, kind, `${what}${result}${detail ? `:\n${detail}` : ""}`);
    }

    private async paramUnit(projectId: string, name: string): Promise<string> {
        const latest = await this.latestVersion(projectId);
        const unit = latest?.params.find((p) => p.name === name)?.unit;
        return unit ? ` ${unit}` : "";
    }

    /**
     * For since_last: what people changed in a project since the previous call on it by an agent acting for this user;
     * marks them as told. The cursor is per user and project, so it needs no connection state. The first call starts
     * from now.
     */
    async catchUp(user: User, projectId: string): Promise<ChangeRecord[]> {
        const seen = await this.store.cursor(user.id, projectId);
        const changes = seen === null ? [] : await this.store.changesSince(seen, projectId);
        const next = changes.at(-1)?.id;
        if (seen === null || next) await this.store.setCursor(user.id, projectId, next ?? (await this.store.latestChangeId()));
        return changes;
    }

    /** Retry only when the worker rejected the digest before executing the requested operation.
     * A changed packer may rearrange identical solids. Keep the original placement for full exports. */
    private async verified<T>(v: VersionRecord, run: (digest: string, plates?: MeshPayload["plates"]) => Promise<T>): Promise<T> {
        if (v.geometryDigest) {
            try {
                return await run(v.geometryDigest, v.savedPlates);
            } catch (err) {
                if (!(
                    err instanceof WorkerError &&
                    err.detail &&
                    typeof err.detail === "object" &&
                    "verifyMesh" in err.detail &&
                    err.detail.verifyMesh === true
                ))
                    throw err;
            }
        }
        const mesh = await this.store.getMesh(v.projectId, v.seq);
        const saved = mesh ? MeshPayloadSchema.parse(JSON.parse(mesh)) : null;
        const rebuilt = await this.geometry.build(v.projectId, v.files, v.overrides, v.profile);
        if (
            !saved ||
            !rebuilt.ok ||
            !rebuilt.geometryDigest ||
            !rebuilt.mesh ||
            !isDeepStrictEqual(saved.parts, rebuilt.mesh.parts) ||
            !isDeepStrictEqual(saved.instances, rebuilt.mesh.instances) ||
            !isDeepStrictEqual(saved.bbox, rebuilt.mesh.bbox)
        )
            throw new UserFacingError(`Cannot reproduce the saved mesh for v${v.seq}. Build a new version and review it first.`);
        const plates = isDeepStrictEqual(saved.plates, rebuilt.mesh.plates) ? undefined : saved.plates;
        await this.store.rememberGeometry(v.projectId, v.seq, rebuilt.geometryDigest, plates);
        return run(rebuilt.geometryDigest, plates);
    }

    // -- links ----------------------------------------------------------------------

    async describe(user: User, projectId: string, seq: number, entities: EntityRef[]): Promise<EntityDescriptor[]> {
        const v = await this.version(projectId, seq);
        try {
            return await this.verified(v, (digest) => this.geometry.describe(projectId, v.files, v.overrides, v.profile, entities, digest));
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
        const stored: StoredLink = {
            id: newId(),
            projectId,
            seq,
            createdAt: new Date().toISOString(),
            label: linkLabel(descriptors),
            entities: descriptors,
            camera,
        };
        await this.store.addLink(stored);
        return this.toLinkRecord(stored);
    }

    /** A link on a project the user may see; any other link is answered as if it didn't exist. */
    async link(user: User, id: string): Promise<LinkRecord> {
        const stored = await this.store.getLink(id);
        if (!stored || !(await this.canAccess(user, stored.projectId))) {
            throw new NotFoundError(`No link "${id}". Links look like ${config.publicUrl}/l/<id>.`);
        }
        return this.toLinkRecord(stored);
    }

    /** A link plus where its entities are in the latest version, re-matched geometrically if the model changed. */
    async resolveLink(user: User, id: string): Promise<ResolvedLink> {
        const link = await this.link(user, id);
        const latest = await this.version(link.projectId);
        if (latest.seq === link.seq) return { link, latest, matches: null };
        try {
            const matches = await this.verified(latest, (digest) =>
                this.geometry.match(link.projectId, latest.files, latest.overrides, latest.profile, link.entities, digest),
            );
            // A numbered copy may move normally as parameters change. Flag possible
            // renumbering only if another copy now occupies its previous pose.
            if (link.entities.some((e) => e.instance?.startsWith(e.part + " #"))) {
                const original = await this.version(link.projectId, link.seq);
                for (const [index, entity] of link.entities.entries()) {
                    const match = matches[index];
                    if (!match?.current || !entity.instance?.startsWith(entity.part + " #")) continue;
                    const before = original.instances.find((i) => i.part === entity.part && i.name === entity.instance);
                    if (!before) continue;
                    const samePose = (i: typeof before) =>
                        i.part === entity.part &&
                        i.position.every((x, k) => Math.abs(x - before.position[k]!) < 0.001) &&
                        i.rotation.every((x, k) => Math.abs(x - before.rotation[k]!) < 0.01);
                    if (!latest.instances.some((i) => i.name === entity.instance && samePose(i)) && latest.instances.some(samePose)) {
                        match.ambiguous = true;
                        match.note += ". Another copy occupies the original position. Confirm the copy before editing.";
                    }
                }
            }
            return { link, latest, matches };
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Could not find the linked entities in v${latest.seq}: ${e.message}`);
        }
    }

    private async toLinkRecord(s: StoredLink): Promise<LinkRecord> {
        const project = await this.store.getProject(s.projectId);
        return { ...s, url: `${config.publicUrl}/l/${s.id}`, projectName: project?.name ?? s.projectId };
    }

    // -- builds and versions --------------------------------------------------

    // A working save is separate from a CAD build. Compare the whole revision
    // before a move/delete, which touches paths outside the active buffer.
    saveDraft(user: User, projectId: string, revision: number, edits: { path: string; content: string | null; base: string | null }[]) {
        return this.withFiles(projectId, async () => {
            await this.assertUnlocked(projectId);
            await this.requireRevision(projectId, revision, "user");
            const files = await this.files(projectId);
            const changed = new Set<string>();
            for (const edit of edits) {
                const path = normalizePath(edit.path);
                if (changed.has(path)) throw new UserFacingError("Duplicate file path.");
                if ((files[path] ?? null) !== edit.base) throw new ConflictError(path + " changed since you opened it.", path, files[path] ?? "");
                if (edit.content === null) {
                    if (path === "model.py") throw new UserFacingError("The entry file model.py is required.");
                    delete files[path];
                } else files[path] = edit.content;
                changed.add(path);
            }
            for (const path of Object.keys(files)) {
                const dirs = path.split("/");
                dirs.pop();
                while (dirs.length) {
                    if (Object.hasOwn(files, dirs.join("/"))) throw new UserFacingError("A file blocks the folder for " + path);
                    dirs.pop();
                }
            }
            await this.store.commitFiles(projectId, files, "user", user.id, true);
            this.clearUndo(projectId);
            await this.store.addChange(projectId, user.id, "code", "saved working files " + [...changed].join(", ") + ". Review them before building.");
            events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
            return { revision: revision + 1 };
        });
    }

    build(_user: User, projectId: string, summary: string, author: Author, expectedRevision?: number): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                if (!(await this.store.getProject(projectId))) throw new NotFoundError(`No project "${projectId}". It may have been deleted.`);
                if (expectedRevision !== undefined) {
                    await this.assertUnlocked(projectId);
                    await this.requireRevision(projectId, expectedRevision, "user");
                }
                return this.capture(projectId);
            });
            return this.buildNow(input, summary, author);
        });
    }

    /** Call with the file queue held. All inputs are detached from the working files. */
    private async capture(projectId: string) {
        const [files, profile, { revision }] = await Promise.all([this.files(projectId), this.projectProfile(projectId), this.store.workingState(projectId)]);
        return { projectId, files, profile, revision, spec: await this.store.spec(projectId) };
    }

    private async buildNow(input: Awaited<ReturnType<Workspace["capture"]>>, summary: string, author: Author): Promise<BuildOutcome> {
        const { projectId, files, profile, revision } = input;
        const to = await this.audience(projectId);
        await this.store.setBuildStatus(projectId, { state: "building", revision, startedAt: new Date().toISOString() });
        events.emit({ type: "build.started", projectId }, to);
        let outcome: BuildOutcome;
        try {
            const result = await this.geometry.build(projectId, files, {}, profile);
            outcome = await this.saveBuild(projectId, summary, author, files, profile, result, input.spec);
            if (!outcome.version || outcome.unchanged)
                await this.store.setBuildStatus(
                    projectId,
                    outcome.version ? { state: "idle" } : { state: "failed", revision, error: result.error, at: new Date().toISOString() },
                );
        } catch (err) {
            const error = workerFailure(err);
            try {
                await this.store.setBuildStatus(projectId, { state: "failed", revision, error, at: new Date().toISOString() });
            } finally {
                events.emit({ type: "build.finished", projectId, ok: false, version: null, error }, to);
            }
            throw new UserFacingError(`${error.type}: ${error.message}`);
        }
        events.emit({ type: "build.finished", projectId, ok: !!outcome.version, version: outcome.version?.seq ?? null, error: outcome.result.error }, to);
        if (outcome.version && !outcome.unchanged) events.emit({ type: "projects.changed" }, to);
        return outcome;
    }

    private async saveBuild(
        projectId: string,
        summary: string,
        author: Author,
        files: Record<string, string>,
        profile: PrinterProfile,
        result: WorkerBuildResult,
        spec: Spec,
    ): Promise<BuildOutcome> {
        if (!result.ok || !result.mesh) {
            return { result, version: null, unchanged: false };
        }

        if (!result.geometryDigest) throw new UserFacingError("The geometry worker is out of date. Update it before building.");
        const latest = await this.latestVersion(projectId);
        const hasChecks = Object.keys(files).some((p) => p === "checks.py" || (p.startsWith("checks/") && p.endsWith(".py")));
        let declarations: Declaration[] = spec.items ?? [];
        if (hasChecks) {
            try {
                declarations = await this.geometry.checks(projectId, files, profile, result.geometryDigest);
                for (const row of declarations) if (row.check.kind !== "python") row.fingerprint = helperFingerprint(row);
            } catch (error) {
                declarations = [
                    {
                        id: "runner-error",
                        title: "Checks could not finish",
                        check: { kind: "python" },
                        execution: { status: "error", detail: workerFailure(error).message.slice(0, 500) },
                    },
                ];
            }
        }
        const report = assess(spec, (latest?.seq ?? 0) + 1, result, latest?.requirements, declarations);
        if (
            latest &&
            isDeepStrictEqual(
                latest.requirements?.items.filter((i) => i.approval !== "removed").map((i) => [i.fingerprint, i.execution]) ?? [],
                declarations.map((i) => [i.fingerprint, i.execution]),
            ) &&
            sameFiles(latest.files, files) &&
            !latest.savedPlates &&
            latest.geometryDigest === result.geometryDigest &&
            isDeepStrictEqual(latest.profile, profile) &&
            isDeepStrictEqual(latest.warnings, result.warnings) &&
            isDeepStrictEqual(latest.problems, result.problems) &&
            isDeepStrictEqual(latest.parts, result.parts) &&
            isDeepStrictEqual(latest.joints, result.joints) &&
            isDeepStrictEqual(latest.params, result.params) &&
            isDeepStrictEqual(latest.assembly, result.assembly)
        ) {
            return { result, version: { ...latest, requirements: assess(spec, latest.seq, latest, latest.requirements) }, unchanged: true };
        }

        const version = await this.store.addVersion({
            projectId,
            author,
            summary: summary.trim() || "Update",
            files,
            overrides: {},
            parts: result.parts,
            params: result.params,
            warnings: result.warnings,
            problems: result.problems,
            assembly: result.assembly,
            instances: result.instances,
            joints: result.joints,
            plates: result.plates,
            profile,
            geometryDigest: result.geometryDigest,
            requirements: report,
            mesh: result.mesh,
        });

        return { result, version, unchanged: false };
    }

    versions(projectId: string, before?: number) {
        return this.store.listVersions(projectId, before);
    }

    /** A version (default: the latest); answers the agent when there is none. */
    async version(projectId: string, seq?: number): Promise<VersionRecord> {
        const v = seq === undefined ? await this.latestVersion(projectId) : await this.store.getVersion(projectId, seq);
        if (!v) throw new NotFoundError(seq ? `No version v${seq}.` : "This project has no successful build yet. Call build first.");
        return v;
    }

    private async latestVersion(projectId: string): Promise<VersionRecord | null> {
        const seq = await this.store.latestSeq(projectId);
        return seq > 0 ? this.store.getVersion(projectId, seq) : null;
    }

    revert(user: User, projectId: string, seq: number, author: Author, revision: number): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                await this.requireRevision(projectId, revision, author);
                if (author === "user") await this.assertUnlocked(projectId);
                const v = await this.version(projectId, seq);

                const current = await this.files(projectId);
                await this.store.commitFiles(projectId, v.files, author, user.id, true);
                this.clearUndo(projectId);
                if (author === "agent") for (const [p, c] of Object.entries(current)) this.pushUndo(projectId, p, c);
                const to = await this.audience(projectId);
                for (const p of new Set([...Object.keys(current), ...Object.keys(v.files)])) {
                    events.emit({ type: "files.changed", projectId, path: p, by: author }, to);
                }
                return this.capture(projectId);
            });
            const outcome = await this.buildNow(input, `Reverted to v${seq}`, author);
            if (author === "user") await this.recordHumanBuild(user, projectId, "revert", `reverted the files to v${seq}`, outcome);
            return outcome;
        });
    }

    /**
     * 3MF and STL hold one plate laid out for printing (default: plate 1); STEP holds the assembly as placed,
     * or one plate when plate is given. parts limits the export to one copy of each named part. The file gets a link
     * (exports.ts) that works without a session, for a day. `tooBig` names the parts a plate export leaves off because
     * they don't fit the printer's build volume.
     */
    async export(user: User, projectId: string, format: "3mf" | "stl" | "step", seq?: number, parts?: string[], plate?: number) {
        const v = await this.version(projectId, seq);
        const project = (await this.store.getProject(projectId))!;
        const plateCount = v.plates.length;
        const onPlate = format !== "step" || plate !== undefined;
        let suffix = parts?.length ? `-${parts.map(slugify).join("+")}` : "";
        if (onPlate && !parts?.length && plateCount > 1) suffix += `-plate${plate ?? 1}`;
        const name = `${slugify(project.name)}-v${v.seq}${suffix}.${format}`;
        try {
            const out = await this.verified(v, (digest, plates) =>
                this.geometry.export(projectId, v.files, v.overrides, v.profile, format, parts, plate, digest, plates),
            );
            const link = await this.exports.save(projectId, name, out.data);
            const tooBig = onPlate ? v.parts.filter((x) => !x.fitsBuildVolume && (!parts?.length || parts.includes(x.name))).map((x) => x.name) : [];
            return { ...out, name, url: link.url, version: v.seq, tooBig, printer: v.profile.printer.name };
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Export failed. ${e.type}: ${e.message}`);
        }
    }

    /** Run inspection code against a version's parts (default: latest). Returns text for the agent. */
    async query(user: User, projectId: string, code: string, seq?: number): Promise<string> {
        const [v, working] = await Promise.all([this.version(projectId, seq), this.store.getFiles(projectId)]);
        try {
            const out = await this.verified(v, (digest) => this.geometry.query(projectId, v.files, v.overrides, v.profile, code, digest));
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

    meshJson(projectId: string, seq: number): Promise<string | null> {
        return this.store.getMesh(projectId, seq);
    }

    private withFiles<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
        return serially(this.fileLocks, projectId, fn);
    }

    /** Builds, and the changes that end in one, run one at a time per project. */
    private withLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
        return serially(this.locks, projectId, fn);
    }
}

/** Runs fn after everything queued before it under the same key has settled. */
function serially<T>(queues: Map<string, Promise<unknown>>, key: string, fn: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    const done = () => {
        if (queues.get(key) === tail) queues.delete(key);
    };
    const tail = run.then(done, done);
    queues.set(key, tail);
    return run;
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

function assertKnown(printerId: string, materialId: string): void {
    if (!PRINTERS.some((p) => p.id === printerId)) throw new UserFacingError(`Unknown printer "${printerId}".`);
    if (!MATERIALS.some((m) => m.id === materialId)) throw new UserFacingError(`Unknown material "${materialId}".`);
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

function workerFailure(err: unknown): BuildError {
    const message = err instanceof Error ? err.message : String(err);
    return { type: err instanceof WorkerError ? "WorkerError" : "Error", message, line: null, file: null, code: null, traceback: "" };
}

import { compare } from "./comparison.ts";
import { assess, helperFingerprint, helper } from "./requirements.ts";
import { isDeepStrictEqual } from "node:util";
import {
    assignPartColors,
    isPrintedPart,
    printedParts,
    type PrintedPartSummary,
    type Requirement,
    type RequirementReport,
    type RequirementAction,
    DEFAULT_PROFILE,
    MATERIALS,
    PRINTERS,
    describePrintSettings,
    describeProcess,
    makeProfile,
    profileKey,
    type BuildError,
    type CameraSpec,
    type AgentEdits,
    type EntityDescriptor,
    type EntityMatch,
    type EntityRef,
    type EstimateReply,
    type LinkRecord,
    MeshPayloadSchema,
    type MeshPayload,
    type PrinterProfile,
    type PrintEstimate,
    type PrintSettings,
    type ProjectDetail,
    type ProjectListItem,
    type ProjectMember,
    type ProjectRole,
    type ProjectSummary,
    type ServerEvent,
    type WorkerBuildResult,
} from "@infill/schemas";
import { config } from "./config.ts";
import { changedRanges, compactDiff, diffLines } from "./diff.ts";
import { events } from "./events.ts";
import type { BlobStore } from "./blobs.ts";
import { Exports } from "./exports.ts";
import { newId } from "./ids.ts";
import { RollingCount } from "./limits.ts";
import { GeometryWorker, WorkerError } from "./geometry.ts";
import { emailKey, normalEmail } from "./members.ts";
import { otherPerson, projectName } from "./names.ts";
import { Store, type ChangeRecord, type MemberRole, type StoredLink, type VersionRecord } from "./store.ts";
import type { Author } from "./db.ts";
import { STARTER_MODEL } from "./templates.ts";
import type { User } from "./users.ts";
import type { LimitState } from "@infill/schemas";

export class UserFacingError extends Error {}

/** What was asked for doesn't exist, or isn't the caller's (the answer is the same, so it reveals nothing). */
export class NotFoundError extends UserFacingError {}

/** The caller sees the project but may not do this there: it's shared with them to view, or only its owner may. */
export class ForbiddenError extends UserFacingError {}

/**
 * What a request does with a project, and so who may make it: see it (anyone it is shared with), change it (its owner,
 * and later the people it is shared with to edit), or what only the owner may (delete it, decide who it is shared with).
 */
export type Access = "view" | "edit" | "own";

/** A change an agent hears about in since_last, and who made it: "the user" it acts for, someone else, or an agent. */
export type SinceLast = ChangeRecord & { who: string };

/** Unbuilt edits that someone else (or, for `by` agent, their agent) made last. */
interface OthersEdits {
    by: Author;
    userId: string;
    paths: string[];
}

function allows(role: ProjectRole, access: Access): boolean {
    if (access === "view") return true;
    if (access === "edit") return role !== "viewer";
    return role === "owner";
}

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

/** The user is at one of their limits (config.limits). The message says which, and what gets them going again. */
export class LimitError extends UserFacingError {}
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

/** What came of an agent setting the print settings (Workspace.setPrintSettings). */
export type PrintSettingsOutcome = {
    before: PrinterProfile;
    /** With the settings asked for. */
    profile: PrinterProfile;
    changed: boolean;
    /** The rebuild, or null when there was none or it didn't finish. */
    outcome: BuildOutcome | null;
    /** Why the rebuild has no version. */
    failure: string | null;
    /** The project's profile and latest version afterwards: someone may have changed the settings meanwhile. */
    now: PrinterProfile;
    latest: VersionRecord | null;
};

const MAX_UNDO = 50;
/** The stretch of time config.limits.builds counts builds over. */
const BUILD_WINDOW_MS = 10 * 60_000;
/** How often one account may ask for higher limits in a day: each asking is an email to a person. */
const LIMIT_REQUESTS_A_DAY = 3;
/** How many addresses one project may be shared with. */
const MAX_MEMBERS = 50;
/** How many people one account may share projects with in a day: each is an email to someone who didn't ask for it. */
const INVITES_A_DAY = 30;

/** No limit on anything, for an account they don't apply to. */
const NO_LIMITS: Readonly<typeof config.limits> = { sandboxes: 0, builds: 0, projects: 0, storageMb: 0 };

/** Whether someone can ask for higher limits here: there is a limit, somewhere to send the request, and a way to send it. */
export function canRequestLimits(): boolean {
    return Object.values(config.limits).some(Boolean) && Boolean(config.limitRequestsTo) && (Boolean(config.resendApiKey) || !config.hosted);
}

/** What a refusal adds, where asking is possible: the limits are there against abuse, not to hold anyone's work back. */
function orAskForMore(): string {
    return canRequestLimits() ? ` If you need more, ask for higher limits at ${config.publicUrl}/account.` : "";
}

/**
 * The workspace service: the one place that reads and writes projects.
 * MCP tools and the browser API are both thin layers on top of this.
 *
 * Methods that act for someone take the user first. Methods that take only a project id expect a project the caller
 * has already resolved: with resolveProject for an agent, or openProject for the browser. Those are the access checks.
 *
 * Builds serialize per project. Acquire the file queue inside the build queue to apply
 * edits and capture the inputs together. Release it before running CAD so an agent
 * can read and edit the next revision. Never acquire the queues in reverse order.
 */
export class Workspace {
    /** Per project and file: what it held before each agent's edit, and whose agent made that edit. */
    private undo = new Map<string, { content: string; userId: string }[]>();
    private fileLocks = new Map<string, Promise<unknown>>();
    private locks = new Map<string, Promise<unknown>>();
    /** Print estimates being worked out, by project, version, plate and settings: whoever asks meanwhile waits for the same one. */
    private estimating = new Map<string, Promise<PrintEstimate | null>>();
    /** Builds that save a version, by the owner of the project they ran for (config.limits.builds). */
    private readonly buildStarts = new RollingCount(BUILD_WINDOW_MS);
    private readonly limitRequests = new RollingCount(86_400_000);
    private readonly invites = new RollingCount(86_400_000);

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

    /** The user's projects and the ones shared with them, with their latest build summarized, for the browser's project cards. */
    async listProjectItems(user: User): Promise<ProjectListItem[]> {
        await this.claimInvites(user);
        const [own, shared] = await Promise.all([this.store.listProjects(user.id), this.store.sharedWith(user.id)]);
        const [latest, owners] = await Promise.all([
            this.store.latestBuilds([...own, ...shared].map((p) => p.id)),
            this.ownerNames(shared.map((p) => p.ownerId)),
        ]);
        const items: ProjectListItem[] = [
            ...own.map((p) => ({ ...p, role: "owner" as const, sharedBy: null, latest: latest.get(p.id) ?? null })),
            ...shared.map(({ role, ownerId, ...p }) => ({ ...p, role, sharedBy: owners.get(ownerId) ?? "", latest: latest.get(p.id) ?? null })),
        ];
        return items.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }

    /** For agents: the user's projects and those shared with them to edit, last changed first. `sharedBy` names the owner of a shared one. */
    async agentProjects(user: User): Promise<(ProjectSummary & { sharedBy: string | null })[]> {
        await this.claimInvites(user);
        const [own, shared] = await Promise.all([this.store.listProjects(user.id), this.store.sharedWith(user.id)]);
        const editable = shared.filter((p) => p.role === "editor");
        const owners = await this.ownerNames(editable.map((p) => p.ownerId));
        return [...own.map((p) => ({ ...p, sharedBy: null })), ...editable.map((p) => ({ ...p, sharedBy: owners.get(p.ownerId) ?? "" }))].toSorted((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt),
        );
    }

    /**
     * The access check for agents: a project id or an exact (case-insensitive) name, among the projects an agent acting
     * for the user works on: theirs, and those shared with them to edit. A project they can't see gets the same answer
     * as one that doesn't exist.
     */
    async resolveProject(user: User, ref: string): Promise<ProjectSummary> {
        const byId = await this.store.getProject(ref);
        const role = byId && (await this.roleOf(user, byId.id));
        if (byId && role && allows(role, "edit")) return byId;
        if (byId && role)
            throw new UserFacingError(`"${byId.name}" is shared with the user to view, so it is not open to agents. Its owner can share it with them to edit.`);
        const matches = (await this.agentProjects(user)).filter((p) => p.name.toLowerCase() === ref.toLowerCase());
        if (matches.length === 1) return matches[0]!;
        if (matches.length > 1) throw new UserFacingError(`Several projects are named "${ref}". Use the id: ${matches.map((m) => m.id).join(", ")}`);
        throw new NotFoundError(`No project "${ref}". Use list_projects to see what exists.`);
    }

    /**
     * The access check for the browser: a project, by id, that the user may `access`. One they can't see at all gets the
     * same answer as one that doesn't exist; one they see but may not do this to is refused (403).
     */
    async openProject(user: User, id: string, access: Access): Promise<{ project: ProjectSummary; role: ProjectRole }> {
        const project = await this.store.getProject(id);
        const role = project && (await this.roleOf(user, project.id));
        if (!project || !role) throw new NotFoundError(`No project "${id}".`);
        if (!allows(role, access))
            throw new ForbiddenError(
                access === "own" ? "Only the project's owner can do this." : "This project is shared with you to view, so you can't change it.",
            );
        return { project, role };
    }

    /** What the user is to a project: its owner, someone it is shared with (taking an invite to their address first), or nothing. */
    private async roleOf(user: User, projectId: string): Promise<ProjectRole | null> {
        const owner = await this.store.projectOwner(projectId);
        if (!owner) return null;
        if (owner === user.id) return "owner";
        const role = await this.store.memberRole(projectId, user.id);
        if (role || !(await this.claimInvites(user))) return role;
        return this.store.memberRole(projectId, user.id);
    }

    /** The user takes the invites to their verified address that nobody has taken yet. Returns how many. */
    private async claimInvites(user: User): Promise<number> {
        const email = await this.store.verifiedEmail(user.id);
        return email ? this.store.claimInvites(user.id, emailKey(email)) : 0;
    }

    /** Who hears about changes to a project: its owner and everyone it is shared with. */
    private async audience(projectId: string): Promise<string[]> {
        const owner = await this.store.projectOwner(projectId);
        return owner ? [owner, ...(await this.store.memberUsers(projectId))] : [];
    }

    /**
     * Who hears about unbuilt work: file edits, agents' tool calls, a failed build's error. Everyone but those it's shared
     * with to view, who see the project as last built.
     */
    private async draftAudience(projectId: string): Promise<string[]> {
        const owner = await this.store.projectOwner(projectId);
        return owner ? [owner, ...(await this.store.memberUsers(projectId, ["editor"]))] : [];
    }

    private async ownerNames(ids: string[]): Promise<Map<string, string>> {
        const unique = [...new Set(ids)];
        const contacts = await Promise.all(unique.map((id) => this.store.contact(id)));
        return new Map(unique.map((id, i) => [id, contacts[i]?.name ?? ""]));
    }

    // -- sharing ----------------------------------------------------------------
    // The owner shares a project with addresses, to view or to edit. Whoever signs in with one (a password, Google,
    // GitHub: the account's verified address counts) sees the project, and the invite is theirs from then on
    // (members.ts). Someone it's shared with to edit changes it as its owner does, and so do their agents. Only the
    // owner shares it and deletes it.

    /** Who the project is shared with. Only its owner asks (the routes check). */
    members(projectId: string): Promise<ProjectMember[]> {
        return this.store.members(projectId);
    }

    /**
     * The owner shares the project with an address. `invited` says whether it is new, and so whether the caller emails
     * them; the answer is the same whether the address has an account here or not, so it tells nobody who uses Infill.
     */
    async share(user: User, projectId: string, address: string, role: MemberRole = "viewer"): Promise<{ member: ProjectMember; invited: boolean }> {
        const email = normalEmail(address);
        const key = emailKey(email);
        const own = await this.store.verifiedEmail(user.id);
        if (own && emailKey(own) === key) throw new UserFacingError("That's your own address: the project is already yours.");
        const member = async () => (await this.store.members(projectId)).find((m) => emailKey(m.email) === key)!;
        const full = () => new UserFacingError(`A project can be shared with ${MAX_MEMBERS} people. Remove someone to add another.`);
        const members = await this.store.members(projectId);
        // Inviting someone again changes nothing, whatever the role: only setRole does, so an invite can't demote an editor.
        const existing = members.find((m) => emailKey(m.email) === key);
        if (existing) return { member: existing, invited: false };
        if (members.length >= MAX_MEMBERS) throw full();
        if (this.invites.take(user.id, INVITES_A_DAY))
            throw new LimitError(`You shared projects with ${INVITES_A_DAY} people today, which is the most an account can in a day. Share again tomorrow.`);
        // The checks above answer most calls; adding decides for two at once (the same address twice, or the last place).
        const added = await this.store.addMember(projectId, email, key, role, MAX_MEMBERS);
        if (added === "full") throw full();
        if (added === "shared") return { member: await member(), invited: false };
        // Someone with an account at exactly this address takes the invite now, and their project list shows it at once.
        // Anyone else (no account yet, or another spelling of a Gmail address) takes it when they next sign in.
        const invitee = await this.store.userWithEmail(email);
        if (invitee && invitee !== user.id && (await this.store.claimInvites(invitee, key))) events.emit({ type: "projects.changed" }, [invitee]);
        return { member: await member(), invited: true };
    }

    /** The owner changes what someone the project is shared with may do. Their open pages follow at once. */
    async setRole(projectId: string, address: string, role: MemberRole): Promise<ProjectMember> {
        const key = emailKey(address);
        const taken = await this.store.setMemberRole(projectId, key, role);
        if (taken === undefined) throw new NotFoundError(`The project isn't shared with ${normalEmail(address)}.`);
        if (taken) {
            events.emit({ type: "project.changed", projectId }, [taken]);
            events.emit({ type: "projects.changed" }, [taken]);
        }
        return (await this.store.members(projectId)).find((m) => emailKey(m.email) === key)!;
    }

    /** The owner stops sharing the project with an address. Whoever took the invite loses the project at once. */
    async unshare(projectId: string, address: string): Promise<void> {
        const taken = await this.store.removeMember(projectId, emailKey(address));
        if (taken === undefined) throw new NotFoundError(`The project isn't shared with ${normalEmail(address)}.`);
        if (taken) this.gone(projectId, taken);
    }

    /** Someone a project is shared with takes it off their list. Its owner can't: they delete it instead. */
    async leave(user: User, projectId: string): Promise<void> {
        if (!(await this.store.leave(projectId, user.id))) throw new UserFacingError("This project is yours. Delete it instead.");
        this.gone(projectId, user.id);
    }

    /** Tells a user's open pages that a project isn't theirs to see any more. */
    private gone(projectId: string, userId: string): void {
        events.emit({ type: "project.removed", projectId }, [userId]);
        events.emit({ type: "projects.changed" }, [userId]);
    }

    /**
     * An agent's tool call, for the History tab of whoever works on the project (or the caller's screen, without one).
     * Its detail can be unbuilt code, so viewers don't hear it.
     */
    async activity(user: User, projectId: string | null, tool: string, detail: string): Promise<void> {
        const to = projectId ? await this.draftAudience(projectId) : [user.id];
        // Others see whose agent it is; the user's own screen needs no name.
        const name = to.some((id) => id !== user.id) ? ((await this.store.contact(user.id))?.name ?? "") : "";
        events.emit({ type: "activity", projectId, tool, detail, at: new Date().toISOString(), by: { id: user.id, name } }, to);
    }

    async createProject(user: User, name: string, model?: string, checks?: string): Promise<ProjectSummary> {
        const shown = projectName(name);
        if (!shown) throw new UserFacingError("Project name must not be empty.");
        const most = (await this.limitsOf(user.id)).projects;
        if (most && (await this.store.storedBy(user.id)).projects >= most)
            throw new LimitError(
                `You have ${most} projects, which is the most an account can hold. Delete one you no longer need to make another.${orAskForMore()}`,
            );
        const id = newId();
        const { printer, material } = await this.defaultProfile(user);
        const project = await this.store.createProject(id, user.id, shown, { printer: printer.id, material: material.id });
        await this.store.putFile(id, "model.py", model ?? STARTER_MODEL);
        if (checks) await this.store.putFile(id, "checks.py", checks);
        events.emit({ type: "projects.changed" }, [user.id]);
        return project;
    }

    /**
     * A project as `role` sees it: whose it is, its files, its latest version and what is happening to it. Someone it's
     * shared with to view sees the files as last built: the working files may hold the owner's unbuilt drafts.
     */
    async detail(projectId: string, role: ProjectRole = "owner"): Promise<ProjectDetail> {
        const [project, files, agentEdits, printer, state, owner] = await Promise.all([
            this.store.getProject(projectId),
            this.files(projectId),
            this.agentEdits(projectId),
            this.store.projectPrinter(projectId),
            this.store.workingState(projectId),
            this.store.projectOwner(projectId),
        ]);
        if (!project || !printer || !owner) throw new NotFoundError(`No project "${projectId}".`);
        const latest = project.latestVersion ? await this.version(projectId, project.latestVersion) : null;
        const versions = latest ? [summaryOf(latest)] : [];
        // A viewer sees the project as last built: not the working files, an agent's unbuilt edits, or why building them failed.
        const viewer = role === "viewer";
        const shown = viewer ? (latest?.files ?? {}) : files;
        return {
            ...project,
            ...state,
            build: viewer && state.build.state === "failed" ? { state: "idle" } : state.build,
            role,
            sharedBy: role === "owner" ? null : ((await this.store.contact(owner))?.name ?? ""),
            files: shown,
            versions,
            requirements: workingReport(latest, shown, state.revision),
            agentEdits: viewer ? null : agentEdits,
            profile: makeProfile(printer.printer, printer.material, printer.print),
        };
    }

    async requirements(projectId: string, seq?: number) {
        if (seq !== undefined) {
            const v = await this.version(projectId, seq);
            return v.requirements ?? { revision: 0, seq, items: [] };
        }
        const [latest, files, state] = await Promise.all([this.latestVersion(projectId), this.files(projectId), this.store.workingState(projectId)]);
        return workingReport(latest, files, state.revision);
    }

    // Definition edits write the same files as agents do. A stale source span
    // must never replace text from an intervening edit.
    editRequirements(user: User, projectId: string, revision: number, version: number | null, change: RequirementAction) {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                await this.requireRevision(projectId, revision, "user");
                const latest = await this.latestVersion(projectId);
                if ((latest?.seq ?? null) !== version) throw new RevisionConflictError("Checks or the model changed. Review the latest version.");
                const item = latest?.requirements?.items.find((i) => i.id === change.id);
                if (change.id && !item) throw new NotFoundError("Check no longer exists.");
                if (item?.discoveryError) throw new UserFacingError("Rebuild successfully before changing this check.");
                const id = item?.id ?? newId();
                if (latest && (await this.hasUnbuiltEdits(projectId))) throw new RevisionConflictError("Build the pending changes before editing checks.");
                if (change.action === "save" && change.item.check.kind === "python") throw new UserFacingError("Custom checks must be edited in their file.");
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
                } else if (replacement) {
                    if (!/^from infill import check\s*$/m.test(source)) source += "\nfrom infill import check\n";
                    source += "\n" + replacement + "\n";
                }
                await this.assertMayBuild(user, projectId);
                const text = change.action === "save" ? "Saved check " + change.item.title : "Removed check " + item?.title;
                await this.store.commitFiles(projectId, { [file]: source }, "user", user.id, false, text + ". See list_checks for current targets.");
                this.clearUndo(projectId);
                events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
                return this.capture(projectId);
            });
            await this.buildNow(input, "Updated design checks", "user", user.id);
            return this.requirements(projectId);
        });
    }

    async versionSummary(projectId: string, seq: number) {
        return summaryOf(await this.version(projectId, seq));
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
    async renameProject(user: User, projectId: string, to: string): Promise<ProjectSummary> {
        const name = projectName(to);
        if (!name) throw new UserFacingError("Project name must not be empty.");
        const project = await this.store.getProject(projectId);
        if (!project) throw new NotFoundError(`No project "${projectId}".`);
        if (name === project.name) return project;
        await this.store.renameProject(projectId, name);
        await this.store.addChange(projectId, user.id, "rename", `renamed the project from "${project.name}" to "${name}"`);
        const audience = await this.audience(projectId);
        events.emit({ type: "projects.changed" }, audience);
        events.emit({ type: "project.changed", projectId }, audience);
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
                events.emit({ type: "project.removed", projectId }, to);
                events.emit({ type: "projects.changed" }, to);
                return project;
            }),
        );
    }

    // -- printer profile --------------------------------------------------------

    /** The printer, material and print settings the project builds for; its builds, checks and exports use them. */
    async projectProfile(projectId: string): Promise<PrinterProfile> {
        const printer = await this.store.projectPrinter(projectId);
        if (!printer) throw new NotFoundError(`No project "${projectId}".`);
        return makeProfile(printer.printer, printer.material, printer.print);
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
     * The user picks another printer, material or print settings for a project (without `print` it keeps the ones it has).
     * The agent hears about it in since_last; `changed` says whether it was a change, after which the caller rebuilds the
     * project (rebuildForProfile).
     */
    async setProjectProfile(
        user: User,
        projectId: string,
        printerId: string,
        materialId: string,
        print?: PrintSettings,
    ): Promise<{ profile: PrinterProfile; changed: boolean }> {
        return this.withFiles(projectId, async () => {
            assertKnown(printerId, materialId);
            const before = await this.projectProfile(projectId);
            const profile = makeProfile(printerId, materialId, print ?? before.print);
            if (profileKey(before) === profileKey(profile)) return { profile, changed: false };
            // The rebuild that follows is a build like any other. Refused here, so the printer stays what the versions are for.
            if (await this.rebuildsForProfile(projectId)) await this.assertMayBuild(user, projectId);
            await this.saveProfile(projectId, profile);
            const c = profile.material.clearances;
            const settings = `print settings to ${describePrintSettings(profile.print)} (${describeProcess(profile)})`;
            const told = samePrinter(before, profile)
                ? `changed the ${settings}`
                : `changed the printer profile to ${profile.printer.name} · ${profile.material.name} (clearance per side: press ${c.press}, snug ${c.snug}, sliding ${c.sliding}, loose ${c.loose} mm; build volume ${profile.printer.buildVolume.join(" × ")} mm)` +
                  (describePrintSettings(before.print) === describePrintSettings(profile.print) ? "" : ` and the ${settings}`);
            await this.store.addChange(projectId, user.id, "profile", `${told}. The next build uses it.`);
            return { profile, changed: true };
        });
    }

    /**
     * An agent sets how the project prints, all of it: what it leaves out goes back to the preset's own value. The
     * latest version is rebuilt unless it has these settings already, so what is exported next has them. Not while
     * there are unbuilt edits, anyone's: then the next build uses them. The settings are saved whatever becomes of the
     * rebuild, and someone may change them again while it waits its turn, so the caller hears what holds afterwards.
     */
    async setPrintSettings(user: User, projectId: string, print: PrintSettings): Promise<PrintSettingsOutcome> {
        const rebuilds = async (profile: PrinterProfile) => {
            const latest = await this.latestVersion(projectId);
            return latest !== null && latest.profileKey !== profileKey(profile) && !(await this.hasUnbuiltEdits(projectId));
        };
        const set = await this.withFiles(projectId, async () => {
            const before = await this.projectProfile(projectId);
            const profile = makeProfile(before.printer.id, before.material.id, print);
            const changed = profileKey(before) !== profileKey(profile);
            const rebuild = await rebuilds(profile);
            if (rebuild) await this.assertMayBuild(user, projectId);
            if (changed) {
                await this.saveProfile(projectId, profile);
                const what = `changed the print settings to ${describePrintSettings(profile.print)} (${describeProcess(profile)}). The next build uses it.`;
                await this.store.addChange(projectId, user.id, "profile", what, undefined, { author: "agent" });
            }
            return { before, profile, changed, rebuild };
        });
        let outcome: BuildOutcome | null = null;
        let failure: string | null = null;
        if (set.rebuild) {
            try {
                outcome = await this.withLock(projectId, async () => {
                    const input = await this.withFiles(projectId, async () =>
                        (await rebuilds(await this.projectProfile(projectId))) ? this.capture(projectId) : null,
                    );
                    return input && this.buildNow(input, `Print settings: ${describePrintSettings(input.profile.print)}`, "agent", user.id);
                });
                failure = outcome && !outcome.version ? (outcome.result.error?.message ?? "no reason given") : null;
            } catch (err) {
                // Out of time, or the worker is gone. The settings are saved, so that isn't all there is to say.
                if (!(err instanceof UserFacingError) || err instanceof NotFoundError) throw err;
                failure = err.message;
            }
            if (outcome?.version)
                await this.recordAgentBuild(
                    user,
                    projectId,
                    "profile",
                    `rebuilt the project for ${describePrintSettings(outcome.version.profile.print)}`,
                    outcome,
                );
        }
        const [now, latest] = await Promise.all([this.projectProfile(projectId), this.latestVersion(projectId)]);
        return { before: set.before, profile: set.profile, changed: set.changed, outcome, failure, now, latest };
    }

    private async saveProfile(projectId: string, { printer, material, print }: PrinterProfile): Promise<void> {
        await this.store.setProjectPrinter(projectId, { printer: printer.id, material: material.id, print });
        events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
    }

    /**
     * After the user picks another printer, material or print settings for a project: rebuild it, so its plates,
     * clearances and exports match. Skipped while the agent has unbuilt edits (its next build uses the profile).
     */
    rebuildForProfile(user: User, projectId: string): Promise<BuildOutcome | null> {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                if (!(await this.rebuildsForProfile(projectId))) return null;
                return { ...(await this.capture(projectId)), others: await this.othersEdits(user, projectId) };
            });
            if (!input) return null;
            const p = input.profile;
            const latest = await this.latestVersion(projectId);
            const settingsOnly = latest !== null && samePrinter(latest.profile, p);
            const target = settingsOnly ? describePrintSettings(p.print) : `${p.printer.name} · ${p.material.name}`;
            const outcome = await this.buildNow(input, settingsOnly ? `Print settings: ${target}` : `Rebuilt for ${target}`, "user", user.id);
            // The agent doesn't see this build's result, so it hears what the new printer broke (a part too big for its bed).
            const problems = outcome.version ? outcome.result.problems : [];
            const detail = problems.length ? `PROBLEMS:\n${problems.map((x) => `- ${x}`).join("\n")}` : "";
            if (!outcome.unchanged) await this.recordHumanBuild(user, projectId, "profile", `rebuilt the project for ${target}`, outcome, detail);
            await this.recordOthersEdits(user, projectId, "user", input.others, outcome);
            return outcome;
        });
    }

    /** Whether a new printer, material or print settings rebuild the project now: it has a version, and no agent is mid-change. */
    private async rebuildsForProfile(projectId: string): Promise<boolean> {
        return (await this.store.latestSeq(projectId)) > 0 && !(await this.agentEdits(projectId));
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
        if (by === "agent") await this.agentTakesOver(user, projectId);
        const files = await this.store.getFiles(projectId);
        await this.store.commitFiles(projectId, { [p]: content }, by, user.id);
        if (by === "user") this.clearUndo(projectId);
        else if (p in files) this.pushUndo(user, projectId, p, files[p]!);
        // A new file: nothing to go back to, and what a file of that name held before isn't this edit's to undo.
        else this.undo.delete(`${projectId}:${p}`);
        events.emit({ type: "files.changed", projectId, path: p, by }, await this.draftAudience(projectId));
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

    /**
     * Puts a file back as it was before the last agent's edit to it, if one of this user's agents made that edit. Someone
     * else's edit isn't theirs to undo, and neither is one of their own that someone else's came after.
     */
    undoEdit(user: User, projectId: string, filePath: string, by: Author, revision: number): Promise<string> {
        return this.withFiles(projectId, async () => {
            await this.requireRevision(projectId, revision);
            const p = normalizePath(filePath);
            const stack = this.undo.get(`${projectId}:${p}`);
            const last = stack?.at(-1);
            if (!stack || !last) throw new UserFacingError(`No edits to undo for ${p}.`);
            if (last.userId !== user.id)
                throw new UserFacingError(
                    `The last edit to ${p} was by the agent of someone else the project is shared with, so undo_edit leaves it. View the file and edit it instead.`,
                );
            const previous = last.content;
            if (by === "agent") await this.agentTakesOver(user, projectId);
            await this.store.commitFiles(projectId, { [p]: previous }, by, user.id);
            stack.pop();
            events.emit({ type: "files.changed", projectId, path: p, by }, await this.draftAudience(projectId));
            return previous;
        });
    }

    /** `content` is the file before the edit that this user's agent makes. */
    private pushUndo(user: User, projectId: string, p: string, content: string): void {
        const key = `${projectId}:${p}`;
        const stack = this.undo.get(key) ?? [];
        stack.push({ content, userId: user.id });
        if (stack.length > MAX_UNDO) stack.shift();
        this.undo.set(key, stack);
    }

    // -- agent edits in progress ---------------------------------------------------
    // An agent is "mid-change" while it has edits that are not built into a version yet. The browser says so, and whose
    // agent it is. A person's next edit takes over, and so does the edit of another person's agent: the agent's edits
    // stay in the files, and it reads why on its next call.

    async agentEdits(projectId: string): Promise<AgentEdits | null> {
        const last = await this.store.lastEdit(projectId);
        if (!last || last.by !== "agent") return null;
        const paths = await this.unbuiltPaths(projectId);
        if (!paths.length) return null;
        const by = last.userId ? { id: last.userId, name: (await this.store.contact(last.userId))?.name ?? "" } : null;
        return { since: last.at, paths, by };
    }

    /**
     * A person edits while an agent is mid-change (theirs, or the agent of someone else the project is shared with):
     * record the switch, for that agent. Call inside withFiles, once the edit is sure to go ahead. `revertedTo`: the edit
     * puts that version's files back.
     */
    private async takeOverIfMidChange(user: User, projectId: string, revertedTo?: number): Promise<void> {
        const pending = await this.agentEdits(projectId);
        if (!pending) return;
        await this.store.setLastEdit(projectId, "user", user.id);
        this.clearUndo(projectId);
        await this.store.addChange(projectId, user.id, "takeover", tookOver(pending.paths, "they", revertedTo), undefined, { to: pending.by?.id ?? null });
    }

    /**
     * An agent edits while the agent of someone else the project is shared with is mid-change: that agent hears its
     * edits were taken over. (One person's agents taking turns is that person's work, as before sharing.)
     */
    private async agentTakesOver(user: User, projectId: string, revertedTo?: number): Promise<void> {
        const pending = await this.agentEdits(projectId);
        if (!pending?.by || pending.by.id === user.id) return;
        this.clearUndo(projectId);
        await this.store.addChange(projectId, user.id, "takeover", tookOver(pending.paths, "it", revertedTo), undefined, {
            author: "agent",
            to: pending.by.id,
        });
    }

    /**
     * A build saves whatever the files hold. Before one by `user` or their agent: the unbuilt edits in them that someone
     * else made last, themselves or through their agent. Call inside withFiles, after a take-over and before an edit.
     */
    private async othersEdits(user: User, projectId: string): Promise<OthersEdits | null> {
        const last = await this.store.lastEdit(projectId);
        if (!last?.userId || last.userId === user.id) return null;
        const paths = await this.unbuiltPaths(projectId);
        return paths.length ? { by: last.by, userId: last.userId, paths } : null;
    }

    /** After that build: their agent hears which version has those edits now. Nothing to tell when none was saved. */
    private async recordOthersEdits(user: User, projectId: string, author: Author, edits: OthersEdits | null, outcome: BuildOutcome): Promise<void> {
        if (!edits || !outcome.version || outcome.unchanged) return;
        const whose = edits.by === "agent" ? "your" : "the user's";
        const text = `built ${whose} unbuilt edits (${edits.paths.join(", ")}) into v${outcome.version.seq}; view the files before editing again.`;
        await this.store.addChange(projectId, user.id, "takeover", text, undefined, { author, to: edits.userId });
    }

    private clearUndo(projectId: string) {
        for (const key of this.undo.keys()) if (key.startsWith(projectId + ":")) this.undo.delete(key);
    }

    private async hasUnbuiltEdits(projectId: string): Promise<boolean> {
        return (await this.unbuiltPaths(projectId)).length > 0;
    }

    private async unbuiltPaths(projectId: string): Promise<string[]> {
        const [latest, files] = await Promise.all([this.latestVersion(projectId), this.store.getFiles(projectId)]);
        return changedFiles(files, latest?.files ?? {});
    }

    // -- human changes: sliders, code edits, reverts ------------------------------

    /** A temporary build with parameter overrides, for live slider previews. Nothing is saved. */
    async preview(user: User, projectId: string, overrides: Record<string, unknown>): Promise<WorkerBuildResult> {
        const [files, profile] = await Promise.all([this.store.getFiles(projectId), this.projectProfile(projectId)]);
        try {
            return await this.geometry.build(projectId, files, overrides, profile, { preview: true });
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`${e.type}: ${e.message}`);
        }
    }

    /** Slider release: rewrite the param() default in the code and build a version authored by the user. */
    setParam(user: User, projectId: string, name: string, value: unknown): Promise<BuildOutcome & { old: unknown }> {
        return this.withLock(projectId, async () => {
            await this.assertMayBuild(user, projectId);
            const { files, revision } = await this.withFiles(projectId, () => this.capture(projectId));

            let edit;
            try {
                edit = await this.geometry.setParamDefault(projectId, files, name, value);
            } catch (err) {
                throw new UserFacingError(err instanceof Error ? err.message : String(err));
            }
            const changed = edit.content !== files[edit.path];
            const input = await this.withFiles(projectId, async () => {
                await this.requireRevision(projectId, revision, "user");
                await this.takeOverIfMidChange(user, projectId);
                const others = await this.othersEdits(user, projectId);
                if (changed) await this.writeFileNow(user, projectId, edit.path, edit.content, "user");
                return { ...(await this.capture(projectId)), others };
            });
            const change = `${name} ${edit.oldText} → ${edit.newText}${await this.paramUnit(projectId, name)}`;
            const outcome = await this.buildNow(input, `Set ${changed ? change : `${name} to ${edit.newText}`}`, "user", user.id);
            await this.recordOthersEdits(user, projectId, "user", input.others, outcome);
            if (!changed) return { ...outcome, old: edit.old };
            await this.recordHumanBuild(user, projectId, "param", `set param ${change} (${edit.path} line ${edit.line})`, outcome);
            return { ...outcome, old: edit.old };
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

    /**
     * An agent saved a new version: the agents of the others the project is shared with hear about it. (Its own person's
     * agents don't: that's their own work.) Nothing to tell when nothing was saved.
     */
    private async recordAgentBuild(user: User, projectId: string, kind: ChangeRecord["kind"], what: string, outcome: BuildOutcome): Promise<void> {
        if (!outcome.version || outcome.unchanged) return;
        await this.store.addChange(projectId, user.id, kind, `${what} → v${outcome.version.seq}`, undefined, { author: "agent" });
    }

    private async paramUnit(projectId: string, name: string): Promise<string> {
        const latest = await this.latestVersion(projectId);
        const unit = latest?.params.find((p) => p.name === name)?.unit;
        return unit ? ` ${unit}` : "";
    }

    /**
     * For since_last: what changed in a project since the previous call on it by an agent acting for this user; marks
     * them as told. The cursor is per user and project, so it needs no connection state. The first call starts from now.
     */
    async catchUp(user: User, projectId: string): Promise<SinceLast[]> {
        const seen = await this.store.cursor(user.id, projectId);
        const changes = seen === null ? [] : await this.store.changesSince(seen, projectId);
        const next = changes.at(-1)?.id;
        if (seen === null || next) await this.store.setCursor(user.id, projectId, next ?? (await this.store.latestChangeId()));
        return this.toldTo(user, changes);
    }

    /** For changes_since: the changes after `after` (from the start without one) that an agent acting for this user hears about. */
    async changesFor(user: User, projectId: string, after: string): Promise<{ cursor: string; changes: SinceLast[] }> {
        const changes = await this.store.changesSince(after, projectId);
        return { cursor: changes.at(-1)?.id ?? after, changes: await this.toldTo(user, changes) };
    }

    /**
     * The changes an agent acting for the user hears about, and who made each: "the user" (the person it acts for),
     * someone else the project is shared with (by name, in quotes), or their agent. Its own person's agents' changes, and those
     * meant for someone else's agents, aren't news to it.
     */
    private async toldTo(user: User, changes: ChangeRecord[]): Promise<SinceLast[]> {
        const told = changes.filter((c) => (c.to === null || c.to === user.id) && !(c.author === "agent" && c.userId === user.id));
        const others = [...new Set(told.map((c) => c.userId).filter((id): id is string => id !== null && id !== user.id))];
        const names = await this.ownerNames(others);
        return told.map((c) => {
            const person = c.userId && c.userId !== user.id ? otherPerson(names.get(c.userId) ?? "") : "the user";
            return { ...c, who: c.author === "agent" ? `${person}'s agent` : person };
        });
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
        const rebuilt = await this.geometry.build(v.projectId, v.files, v.overrides, v.profile, { rebuilds: v.geometryDigest ?? "" });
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

    /**
     * A link on a project the user may `access` (the browser opens links on projects shared with the user; agents work on
     * their user's own); any other link is answered as if it didn't exist.
     */
    async link(user: User, id: string, access: Access): Promise<LinkRecord> {
        const stored = await this.store.getLink(id);
        const role = stored && (await this.roleOf(user, stored.projectId));
        if (!stored || !role || !allows(role, access)) {
            throw new NotFoundError(`No link "${id}". Links look like ${config.publicUrl}/l/<id>.`);
        }
        return this.toLinkRecord(stored);
    }

    /** For an agent: a link on its user's project, plus where its entities are in the latest version, re-matched geometrically if the model changed. */
    async resolveLink(user: User, id: string): Promise<ResolvedLink> {
        const link = await this.link(user, id, "edit");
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
            await this.requireRevision(projectId, revision, "user");
            const files = await this.files(projectId);
            const changed = new Set<string>();
            const changes: string[] = [];
            const diffs: string[] = [];
            for (const edit of edits) {
                const path = normalizePath(edit.path);
                if (changed.has(path)) throw new UserFacingError("Duplicate file path.");
                if ((files[path] ?? null) !== edit.base) throw new ConflictError(path + " changed since you opened it.", path, files[path] ?? "");
                changed.add(path);
                if (edit.base === edit.content) continue;
                const hunks = diffLines(edit.base ?? "", edit.content ?? "");
                const diff = compactDiff(hunks);
                if (diff) diffs.push(edits.length > 1 ? path + "\n" + diff : diff);
                if (edit.content === null) {
                    changes.push("deleted " + path);
                    if (path === "model.py") throw new UserFacingError("The entry file model.py is required.");
                    delete files[path];
                } else {
                    changes.push(edit.base === null ? "created " + path : "edited " + path + " " + changedRanges(hunks));
                    files[path] = edit.content;
                }
            }
            if (!changes.length) return { revision };
            for (const path of Object.keys(files)) {
                const dirs = path.split("/");
                dirs.pop();
                while (dirs.length) {
                    if (Object.hasOwn(files, dirs.join("/"))) throw new UserFacingError("A file blocks the folder for " + path);
                    dirs.pop();
                }
            }
            const detail = diffs.join("\n");
            const note = changes.join(", ") + " (saved draft, not built)" + (detail && detail.length <= 4000 ? ":\n" + detail : "");
            await this.takeOverIfMidChange(user, projectId);
            await this.store.commitFiles(projectId, files, "user", user.id, true, note);
            this.clearUndo(projectId);
            events.emit({ type: "project.changed", projectId }, await this.audience(projectId));
            return { revision: revision + 1 };
        });
    }

    build(user: User, projectId: string, summary: string, author: Author, expectedRevision?: number): Promise<BuildOutcome> {
        return this.withLock(projectId, async () => {
            const input = await this.withFiles(projectId, async () => {
                if (!(await this.store.getProject(projectId))) throw new NotFoundError(`No project "${projectId}". It may have been deleted.`);
                await this.assertMayBuild(user, projectId);
                if (expectedRevision !== undefined) {
                    await this.requireRevision(projectId, expectedRevision, "user");
                    await this.takeOverIfMidChange(user, projectId);
                }
                return { ...(await this.capture(projectId)), others: await this.othersEdits(user, projectId) };
            });
            let outcome: BuildOutcome;
            try {
                outcome = await this.buildNow(input, summary, author, user.id);
            } catch (error) {
                if (author === "user") await this.store.addChange(projectId, user.id, "code", "build FAILED: " + String(error).slice(0, 500));
                throw error;
            }
            if (author === "user") await this.recordHumanBuild(user, projectId, "code", "built working revision " + input.revision, outcome);
            else await this.recordAgentBuild(user, projectId, "code", `built “${summary.trim() || "Update"}”`, outcome);
            await this.recordOthersEdits(user, projectId, author, input.others, outcome);
            return outcome;
        });
    }

    /**
     * Before a build that saves a version, and before anything it would change. What the version stores counts toward
     * the project's owner, whose projects hold it; the build itself toward whoever starts it (config.limits). A refused
     * build counts for nothing.
     */
    private async assertMayBuild(user: User, projectId: string): Promise<void> {
        if (!config.limits.builds && !config.limits.storageMb) return;
        const owner = await this.store.projectOwner(projectId);
        if (!owner) return;
        const { storageMb } = await this.limitsOf(owner);
        if (storageMb) {
            const mb = (await this.store.storedBy(owner)).bytes / 1024 ** 2;
            if (mb >= storageMb)
                throw new LimitError(
                    owner === user.id
                        ? `Your projects hold ${Math.round(mb)} MB of versions, and an account can hold ${storageMb} MB. Delete projects you no longer need to build again.${orAskForMore()}`
                        : `The owner's projects hold ${Math.round(mb)} MB of versions, the most an account can hold, so this project can't save new versions until they delete projects they no longer need.`,
                );
        }
        const { builds } = await this.limitsOf(user.id);
        if (builds) {
            const waitMs = this.buildStarts.take(user.id, builds);
            if (waitMs)
                throw new LimitError(
                    `${builds} builds started in the last ${BUILD_WINDOW_MS / 60_000} minutes, which is the most an account can run. Build again in ${Math.ceil(waitMs / 1000)} s.${orAskForMore()}`,
                );
        }
    }

    /** The limits that apply to a user: the server's (config.limits), or none for an account they were lifted for. */
    private async limitsOf(userId: string): Promise<Readonly<typeof config.limits>> {
        if (!Object.values(config.limits).some(Boolean)) return config.limits;
        return (await this.store.isExempt(userId)) ? NO_LIMITS : config.limits;
    }

    /** What the user may use and what they keep now, for their account page. `limits` is null where nothing limits them. */
    async limitState(user: User): Promise<LimitState> {
        const limits = await this.limitsOf(user.id);
        const limited = Object.values(limits).some(Boolean);
        const kept = await this.store.storedBy(user.id);
        return {
            limits: limited ? { ...limits, buildMinutes: BUILD_WINDOW_MS / 60_000 } : null,
            used: { projects: kept.projects, storageMb: Math.round((kept.bytes / 1024 ** 2) * 10) / 10 },
            canRequest: limited && canRequestLimits(),
        };
    }

    /**
     * Someone asks for higher limits: who they are and what they keep, for the email that tells us (routes/user.ts sends
     * it). Counted per account, so the inbox can't be flooded.
     */
    async limitRequest(user: User): Promise<{ name: string; email: string; state: LimitState }> {
        const state = await this.limitState(user);
        if (!state.canRequest) throw new UserFacingError("There are no limits to raise on this account.");
        const contact = await this.store.contact(user.id);
        if (!contact) throw new NotFoundError("No such account.");
        if (this.limitRequests.take(user.id, LIMIT_REQUESTS_A_DAY))
            throw new LimitError("We have your request, and we'll reply by email. You can ask again tomorrow.");
        return { ...contact, state };
    }

    /** Call with the file queue held. All inputs are detached from the working files. */
    private async capture(projectId: string) {
        const [files, profile, { revision }] = await Promise.all([this.files(projectId), this.projectProfile(projectId), this.store.workingState(projectId)]);
        return { projectId, files, profile, revision };
    }

    /** Builds the captured files and saves a version by `author`: the person `userId`, or their agent. */
    private async buildNow(input: Awaited<ReturnType<Workspace["capture"]>>, summary: string, author: Author, userId: string): Promise<BuildOutcome> {
        const { projectId, files, profile, revision } = input;
        // A failed build's error quotes the files it built, which viewers don't see: they hear only that it ended. Both
        // lists are read when it ends: someone may have lost the project, or become a viewer, while it ran.
        const finished = async (e: Extract<ServerEvent, { type: "build.finished" }>) => {
            const [to, drafts] = await Promise.all([this.audience(projectId), this.draftAudience(projectId)]);
            events.emit(e, drafts);
            events.emit(
                { ...e, error: null },
                to.filter((id) => !drafts.includes(id)),
            );
            if (outcome?.version && !outcome.unchanged) events.emit({ type: "projects.changed" }, to);
        };
        await this.store.setBuildStatus(projectId, { state: "building", revision, startedAt: new Date().toISOString() });
        events.emit({ type: "build.started", projectId }, await this.audience(projectId));
        let outcome: BuildOutcome | null = null;
        try {
            const deadline = performance.now() + config.buildTimeoutMs;
            const last = (await this.latestVersion(projectId))?.geometryDigest;
            const result = await this.geometry.build(projectId, files, {}, profile, { last });
            outcome = await this.saveBuild(projectId, summary, author, userId, files, profile, result, revision, deadline);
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
                await finished({ type: "build.finished", projectId, ok: false, version: null, error });
            }
            throw new UserFacingError(`${error.type}: ${error.message}`);
        }
        await finished({ type: "build.finished", projectId, ok: !!outcome.version, version: outcome.version?.seq ?? null, error: outcome.result.error });
        return outcome;
    }

    private async saveBuild(
        projectId: string,
        summary: string,
        author: Author,
        authorId: string,
        files: Record<string, string>,
        profile: PrinterProfile,
        result: WorkerBuildResult,
        revision: number,
        deadline: number,
    ): Promise<BuildOutcome> {
        if (!result.ok || !result.mesh) {
            return { result, version: null, unchanged: false };
        }

        if (!result.geometryDigest) throw new UserFacingError("The geometry worker is out of date. Update it before building.");
        const latest = await this.latestVersion(projectId);
        const hasChecks = Object.keys(files).some((p) => p === "checks.py" || (p.startsWith("checks/") && p.endsWith(".py")));
        let declarations: Requirement[] = [];
        if (hasChecks) {
            try {
                declarations = await this.geometry.checks(projectId, files, profile, result.geometryDigest, deadline);
                for (const row of declarations) if (row.check.kind !== "python") row.fingerprint = helperFingerprint(row);
            } catch (error) {
                declarations = [
                    {
                        id: "infill:runner-error",
                        discoveryError: true,
                        title: "Checks could not finish",
                        check: { kind: "python" },
                        execution: { status: "error", detail: workerFailure(error).message.slice(0, 500) },
                    },
                ];
            }
        }
        const report = assess(revision, (latest?.seq ?? 0) + 1, result, latest?.requirements, declarations);
        if (
            latest &&
            isDeepStrictEqual(
                latest.requirements?.items.map((i) => [i.id, i.fingerprint, i.execution, i.discoveryError]) ?? [],
                declarations.map((i) => [i.id, i.fingerprint, i.execution, i.discoveryError]),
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
            return { result, version: latest, unchanged: true };
        }

        const version = await this.store.addVersion({
            projectId,
            author,
            authorId,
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
            mesh: { ...result.mesh, colors: await this.colorsFor(result.mesh, latest) },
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
            await this.assertMayBuild(user, projectId);
            const input = await this.withFiles(projectId, async () => {
                await this.requireRevision(projectId, revision, author);
                const v = await this.version(projectId, seq);
                if (author === "user") await this.takeOverIfMidChange(user, projectId, seq);
                else await this.agentTakesOver(user, projectId, seq);

                const current = await this.files(projectId);
                await this.store.commitFiles(projectId, v.files, author, user.id, true);
                this.clearUndo(projectId);
                if (author === "agent") for (const [p, c] of Object.entries(current)) this.pushUndo(user, projectId, p, c);
                const to = await this.draftAudience(projectId);
                for (const p of new Set([...Object.keys(current), ...Object.keys(v.files)])) {
                    events.emit({ type: "files.changed", projectId, path: p, by: author }, to);
                }
                return this.capture(projectId);
            });
            const outcome = await this.buildNow(input, `Reverted to v${seq}`, author, user.id);
            if (author === "user") await this.recordHumanBuild(user, projectId, "revert", `reverted the files to v${seq}`, outcome);
            else await this.recordAgentBuild(user, projectId, "revert", `reverted the files to v${seq}`, outcome);
            return outcome;
        });
    }

    /**
     * 3MF and STL hold one plate laid out for printing (default: plate 1); STEP holds the assembly as placed,
     * or one plate when plate is given. parts limits the export to one copy of each named part. The file gets a link
     * (exports.ts) that works without a session, for a day. `tooBig` names the parts a plate export leaves off because
     * they don't fit the printer's build volume. `notPrinted` names the version's parts that aren't printed (reference
     * parts), which no export holds.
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
            const fits = (x: PrintedPartSummary) => x.fitsBuildVolume || (parts?.length && !parts.includes(x.name));
            const tooBig = onPlate ? printedParts(v.parts).flatMap((x) => (fits(x) ? [] : [x.name])) : [];
            const notPrinted = v.parts.flatMap((x) => (isPrintedPart(x) ? [] : [x.name]));
            // Without a version asked for, the project's settings of now are what the caller expects in the file.
            const current = await this.projectProfile(projectId);
            const outdated = seq === undefined && profileKey(current) !== profileKey(v.profile) ? current : null;
            return { ...out, name, url: link.url, version: v.seq, tooBig, notPrinted, profile: v.profile, outdated };
        } catch (err) {
            const e = workerFailure(err);
            throw new UserFacingError(`Export failed. ${e.type}: ${e.message}`);
        }
    }

    /**
     * What a plate of a version takes to print, with its own print settings or others: worked out once, then saved. Null when
     * a newer version replaced it meanwhile, or the worker stayed busy with other jobs.
     */
    async estimate(v: VersionRecord, plate: number, print?: PrintSettings): Promise<PrintEstimate | null> {
        if (plate > v.plates.length) throw new UserFacingError(`v${v.seq} has ${v.plates.length ? `${v.plates.length} plate(s)` : "nothing on a plate"}.`);
        const profile = print ? makeProfile(v.profile.printer.id, v.profile.material.id, print) : v.profile;
        const settings = profileKey(profile);
        const saved = await this.store.getEstimate(v.projectId, v.seq, plate, settings);
        if (saved) return saved;
        const key = [v.projectId, v.seq, plate, settings].join(" ");
        const running = this.estimating.get(key) ?? this.sliceWhenFree(v, plate, profile, settings).finally(() => this.estimating.delete(key));
        this.estimating.set(key, running);
        return running;
    }

    /** The estimate if there is one, or else whether it's being worked out. `waitMs`: start it, and wait that long for it. */
    async estimateReply(projectId: string, seq: number, plate: number, waitMs?: number): Promise<EstimateReply> {
        const v = await this.version(projectId, seq);
        const settings = profileKey(v.profile);
        if (waitMs === undefined) {
            const estimate = await this.store.getEstimate(projectId, seq, plate, settings);
            return { estimate, pending: !estimate && this.estimating.has([projectId, seq, plate, settings].join(" ")) };
        }
        const estimate = await within(this.estimate(v, plate), waitMs);
        return { estimate: estimate ?? null, pending: estimate === undefined };
    }

    private async sliceWhenFree(v: VersionRecord, plate: number, profile: PrinterProfile, settings: string): Promise<PrintEstimate | null> {
        const wasLatest = (await this.store.latestSeq(v.projectId)) === v.seq;
        for (let attempt = 0; attempt < 5; attempt++) {
            if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
            // After the build that's running, whose version may replace this one.
            await this.withLock(v.projectId, async () => undefined);
            if (wasLatest && (await this.store.latestSeq(v.projectId)) !== v.seq) return null;
            try {
                const out = await this.verified(v, (digest, plates) =>
                    this.geometry.estimate(v.projectId, v.files, v.overrides, v.profile, profile, plate, digest, plates),
                );
                if (!out) continue;
                // Another worker may have a slicer.
                if (!("none" in out && out.none === "unavailable")) await this.store.addEstimate(v.projectId, v.seq, plate, settings, out);
                return out;
            } catch (err) {
                if (err instanceof UserFacingError) throw err;
                throw new UserFacingError(`Couldn't estimate the print. ${workerFailure(err).message}`);
            }
        }
        return null;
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

    /** Use the just-built snapshot directly for MCP's automatic summary. */
    async buildComparison(version: VersionRecord, mesh: MeshPayload) {
        const { projectId, seq } = version;
        const [previous, left] = await Promise.all([this.versionSummary(projectId, seq - 1), this.savedMesh(projectId, seq - 1)]);
        return compare(previous, version, left, mesh);
    }

    private async colorsFor(mesh: MeshPayload, previous: VersionRecord | null) {
        const raw = previous && (await this.store.getMesh(previous.projectId, previous.seq));
        return assignPartColors(mesh, raw ? (JSON.parse(raw) as MeshPayload) : null);
    }

    private async savedMesh(projectId: string, seq: number) {
        const raw = await this.meshJson(projectId, seq);
        if (!raw) throw new NotFoundError("Missing saved mesh for v" + seq + ".");
        return JSON.parse(raw) as MeshPayload;
    }

    async comparison(projectId: string, from?: number, to?: number) {
        const b = summaryOf(await this.version(projectId, to));
        const start = from ?? b.seq - 1;
        if (start < 1) throw new UserFacingError("Only one saved version. Build a second version to compare.");
        if (start === b.seq) throw new UserFacingError("Choose two different versions.");
        const a = await this.versionSummary(projectId, start);
        const [left, right] = await Promise.all([this.savedMesh(projectId, start), this.savedMesh(projectId, b.seq)]);
        const boxes = [left.bbox, right.bbox].filter((box) => box !== null);
        const frame = boxes.length
            ? {
                  min: [0, 1, 2].map((i) => Math.min(...boxes.map((box) => box.min[i]!))) as [number, number, number],
                  max: [0, 1, 2].map((i) => Math.max(...boxes.map((box) => box.max[i]!))) as [number, number, number],
              }
            : undefined;
        return { delta: compare(a, b, left, right), frame };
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

/** What the promise comes to, or undefined if that takes longer than this. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)));
    // It goes on after this gave up on it, and may fail with nobody waiting.
    promise.catch(() => undefined);
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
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

function samePrinter(a: PrinterProfile, b: PrinterProfile): boolean {
    return a.printer.id === b.printer.id && a.material.id === b.material.id;
}

function summaryOf(v: VersionRecord) {
    const { files: _files, overrides: _overrides, geometryDigest: _digest, savedPlates: _plates, ...summary } = v;
    return summary;
}

function workingReport(latest: VersionRecord | null, files: Record<string, string>, revision: number): RequirementReport {
    const unbuiltFiles = changedFiles(files, latest?.files ?? {});
    return { ...(latest?.requirements ?? { seq: latest?.seq ?? null, items: [] }), revision, ...(unbuiltFiles.length ? { unbuiltFiles } : {}) };
}
/** What an agent hears when its unbuilt edits were taken over: by a person ("they") or an agent ("it"), or by a revert to a version. */
function tookOver(paths: string[], by: "they" | "it", revertedTo?: number): string {
    const left =
        revertedTo === undefined
            ? `Your edits are still in the files, but ${by} may change or build them`
            : `Your edits are no longer in the files: ${by} put the files of v${revertedTo} back`;
    return `took over editing while you had unbuilt edits (${paths.join(", ")}). ${left}; view the files before editing again.`;
}

function changedFiles(files: Record<string, string>, base: Record<string, string>) {
    return [...new Set([...Object.keys(files), ...Object.keys(base)])].filter((p) => files[p] !== base[p]).toSorted();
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

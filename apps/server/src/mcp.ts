import { describeComparison } from "./comparison.ts";
import { formatRequirements } from "./requirements.ts";
import type { FastifyBaseLogger } from "fastify";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
    type RequirementReport,
    bambuStudioLink,
    carriesPrintSettings,
    INFILL_PATTERNS,
    describeOverrides,
    describePrintSettings,
    describeProcess,
    describeProfile,
    formatFilament,
    formatPrintTime,
    makeProfile,
    noEstimate,
    noPresetFor,
    profileKey,
    isPrintedPart,
    PrintSettingsSchema,
    printedParts,
    type EntityDescriptor,
    type EntityMatch,
    type PartSummary,
    type PrintedPartSummary,
    type PrinterProfile,
    type PrintEstimate,
    type PrintSettings,
    type ProjectSummary,
    type TimelineEntry,
} from "@infill/schemas";
import type { DisplayOptions, RenderView, ViewName } from "@infill/scene";
import { config } from "./config.ts";
import { DOC_TOPICS, DOCS, docsIndex } from "./docs.ts";
import { MCP_INSTRUCTIONS } from "./instructions.ts";
import type { ExportResult } from "./geometry.ts";
import { oneLine, otherPerson } from "./names.ts";
import type { AgentRenderer } from "./renderer.ts";
import type { User } from "./users.ts";
import {
    numbered,
    UserFacingError,
    within,
    type BuildOutcome,
    type PrintSettingsOutcome,
    type ResolvedLink,
    type SinceLast,
    type Workspace,
} from "./workspace.ts";

type Content = CallToolResult["content"][number];

const revisionArg = z.number().int().nonnegative().describe("Working revision from view or your last edit. On conflict read the file again.");
const viewArg = z.enum(["iso", "front", "back", "top", "bottom", "right", "left"]);

/** The project is an explicit argument on every call: the server keeps no per-connection state (MCP is stateless). */
const projectArg = z.string().describe("Project id (or name), from list_projects, create_project or resolve_link.");

/** What a tool call works on. Resolving the project through it is what puts since_last in front of the result. */
type Call = {
    comparison: (value: Record<string, unknown>) => void;
    report: (requirements: RequirementReport) => void;
    project: (ref: string) => Promise<ProjectSummary>;
    touch: (projectId: string) => void;
};

/** How long estimate_print waits: under the minute many clients give a tool call. */
const ESTIMATE_WAIT_MS = 45_000;

/** How much of one call's input, or one piece of its result, is recorded: a script's output can be any size. */
const MAX_RECORDED_CHARS = 32 * 1024;

function recordedArguments(args: unknown): string {
    const text = JSON.stringify(args);
    return text.length > MAX_RECORDED_CHARS ? JSON.stringify({ truncated: true, start: text.slice(0, MAX_RECORDED_CHARS) }) : text;
}

/** A result as recorded: text as it was, and images (renders, which can be drawn again from the version) only by their size. */
export function recordedResult(content: Content[]): string {
    let remaining = MAX_RECORDED_CHARS;
    return JSON.stringify(
        content.map((c) => {
            if (c.type === "text") {
                const text = c.text.slice(0, remaining);
                remaining -= text.length;
                return c.text.length > text.length ? { type: "text", truncated: true, text } : c;
            }
            if (c.type === "image") return { type: "image", mimeType: c.mimeType, base64Chars: c.data.length };
            return { type: c.type };
        }),
    );
}

/**
 * What clients show for each tool and how they treat it (the MCP tool annotations; connector directories require them):
 * - "reads" changes nothing;
 * - "adds" makes something new and leaves what is there as it was (a project, a version, an export link, inserted lines);
 * - "changes" replaces or removes what is there: the working files. Saved versions stay, and no tool deletes a project.
 */
const TOOLS = {
    list_projects: { title: "List projects", effect: "reads" },
    create_project: { title: "Create project", effect: "adds" },
    get_project: { title: "Get project", effect: "reads" },
    list_checks: { title: "List design checks", effect: "reads" },
    view: { title: "View file", effect: "reads" },
    str_replace: { title: "Replace text in file", effect: "changes" },
    insert: { title: "Insert text in file", effect: "adds" },
    create: { title: "Create or overwrite file", effect: "changes" },
    undo_edit: { title: "Undo last edit", effect: "changes" },
    build: { title: "Build model", effect: "adds" },
    render: { title: "Render model", effect: "reads" },
    query: { title: "Measure the build", effect: "reads" },
    changes_since: { title: "List people's changes", effect: "reads" },
    compare_versions: { title: "Compare versions", effect: "reads" },
    list_versions: { title: "List versions", effect: "reads" },
    revert: { title: "Revert to version", effect: "changes" },
    resolve_link: { title: "Resolve link", effect: "reads" },
    docs: { title: "Read Infill docs", effect: "reads" },
    get_printer_profile: { title: "Get printer profile", effect: "reads" },
    set_print_settings: { title: "Set print settings", effect: "changes" },
    estimate_print: { title: "Estimate print time", effect: "reads" },
    export: { title: "Export for printing", effect: "adds" },
    open_in_slicer: { title: "Open in slicer", effect: "adds" },
} as const satisfies Record<string, { title: string; effect: "reads" | "adds" | "changes" }>;
type ToolName = keyof typeof TOOLS;

/** An MCP server for one request, acting for `user`. */
export function createMcpServer(ws: Workspace, renderer: AgentRenderer, user: User, log: FastifyBaseLogger): McpServer {
    const server = new McpServer({ name: "infill", version: "0.1.0" }, { instructions: MCP_INSTRUCTIONS });

    /** Tools return text, or text plus images. */
    const tool = <Shape extends z.ZodRawShape>(
        name: ToolName,
        description: string,
        shape: Shape,
        run: (args: z.infer<z.ZodObject<Shape>>, call: Call) => Promise<string | Content[]> | string | Content[],
    ) => {
        const { title, effect } = TOOLS[name];
        // Both hints on every tool, and never the open world: a tool only reaches the user's own Infill projects.
        const annotations = { title, readOnlyHint: effect === "reads", destructiveHint: effect === "changes", openWorldHint: false };
        server.registerTool(name, { title, description, annotations, inputSchema: z.object(shape) }, async (args): Promise<CallToolResult> => {
            let projectId = null as string | null;
            let structuredContent: Record<string, unknown> | undefined;
            const call: Call = {
                comparison: (comparison) => {
                    structuredContent = { ...structuredContent, comparison };
                },
                report: (requirements) => {
                    structuredContent = { checks: requirements };
                },
                project: async (ref) => {
                    const p = await ws.resolveProject(user, ref);
                    projectId = p.id;
                    return p;
                },
                touch: (id) => {
                    projectId = id;
                },
            };
            const started = performance.now();
            let result: CallToolResult;
            try {
                const out = await run(args, call);
                result = { structuredContent, content: typeof out === "string" ? [{ type: "text", text: out }] : out };
            } catch (err) {
                const message = err instanceof UserFacingError ? err.message : `Internal error: ${err instanceof Error ? err.message : String(err)}`;
                if (!(err instanceof UserFacingError)) log.error({ err }, `[mcp] ${name} failed`);
                result = { content: [{ type: "text", text: message }], isError: true };
            }
            // A result about a project carries what the human changed there since the agent's previous call on it.
            const since = projectId && name !== "changes_since" ? await ws.catchUp(user, projectId) : [];
            if (since.length) result.content.unshift({ type: "text", text: formatSinceLast(since) });
            // The agent has its answer either way: a call that can't be recorded shows in the log, and doesn't fail.
            await ws.store
                .addToolCall({
                    userId: user.id,
                    projectId,
                    tool: name,
                    args: recordedArguments(args),
                    result: recordedResult(result.content),
                    failed: result.isError === true,
                    durationMs: performance.now() - started,
                })
                .catch((err: unknown) => log.error({ err }, `[mcp] couldn't record a ${name} call`));
            return result;
        });
    };

    // -- projects -------------------------------------------------------------

    tool("list_projects", "List the user's Infill projects, and those shared with them to edit, with their latest version.", {}, async () => {
        const projects = await ws.agentProjects(user);
        if (projects.length === 0) return "No projects yet. Create one with create_project.";
        return projects
            .map(
                (p) =>
                    `- ${p.name} (id: ${p.id}) · ${p.latestVersion ? `v${p.latestVersion}` : "no build yet"} · updated ${p.updatedAt}` +
                    (p.sharedBy === null ? "" : ` · shared with the user by ${p.sharedBy ? otherPerson(p.sharedBy) : "its owner"}, who may edit it too`),
            )
            .join("\n");
    });

    tool(
        "create_project",
        "Create an empty project and return its id at once: pass it as `project` to the other tools. Nothing is built yet. Give the user the viewer link (the browser doesn't open it), then write model.py with create (and checks.py for durable design constraints) and build.",
        { name: z.string().describe("Human-readable project name, e.g. 'Pipe bracket 32 mm'.") },
        async ({ name }, call) => {
            const project = await ws.createProject(user, name);
            call.touch(project.id);
            await ws.activity(user, project.id, "create_project", name);
            return [
                `Created project "${project.name}" (id: ${project.id}). Viewer: ${viewerUrl(project.id)}`,
                "Revision: 0",
                "model.py holds a small starter model and nothing is built yet. Replace it with create, add checks.py for lasting constraints, then build.",
            ].join("\n");
        },
    );

    tool(
        "get_project",
        "A project's viewer link, files, latest version, parts, design checks and unbuilt changes. Call it before working on a project you didn't create in this conversation; give the user the viewer link.",
        { project: projectArg },
        async ({ project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "get_project", p.name);
            const { files: working, versions, profile, requirements: report } = await ws.detail(p.id);
            const files = Object.keys(working);
            const latest = versions[0];
            const lines = [
                `Project "${p.name}" (id: ${p.id}). Viewer: ${viewerUrl(p.id)}`,
                `Files: ${files.join(", ")}`,
                `Printer: ${profile.printer.name} · ${profile.material.name} · ${describePrintSettings(profile.print)} (get_printer_profile has the clearances and print settings)`,
            ];
            if (latest) {
                lines.push(`Latest version: v${latest.seq} "${latest.summary}"`);
                lines.push(formatParts(latest.parts));
            } else lines.push("No successful build yet.");
            if (report.items.length || report.changes?.length || report.unbuiltFiles?.length) {
                lines.push(formatRequirements(report));
                call.report(report);
            }
            return lines.join("\n");
        },
    );

    tool(
        "list_checks",
        "Read design checks before editing and after building. Reports targets, measured results, regressions and changes. If unbuiltFiles is present the results are outdated. Pass version for a snapshot. See docs(topic='checks').",
        { project: projectArg, version: z.number().int().positive().optional() },
        async ({ project, version }, call) => {
            const p = await call.project(project);
            const report = await ws.requirements(p.id, version);
            call.report(report);
            return formatRequirements(report);
        },
    );

    // -- editing (Anthropic text editor semantics) -------------------------------

    tool(
        "view",
        "Show a project file with line numbers (default model.py). Use view_range [start, end] for part of a file; end -1 means to the end. Pass path '/' to list files.",
        {
            path: z.string().default("model.py"),
            view_range: z.tuple([z.number().int(), z.number().int()]).optional(),
            project: projectArg,
        },
        async ({ path, view_range, project }, call) => {
            const p = await call.project(project);
            const { revision, content } = await ws.snapshot(p.id, path);
            const [start, end] = view_range ?? [1, -1];
            const shown = path === "/" || path === "." || !path ? content || "(no files)" : numbered(content, start, end === -1 ? undefined : end);
            return `Revision: ${revision}\n${shown}`;
        },
    );

    tool(
        "str_replace",
        "Replace one exact occurrence of old_str with new_str in a project file. old_str must match exactly (including whitespace) and be unique. Does not build.",
        {
            path: z.string().default("model.py"),
            old_str: z.string(),
            new_str: z.string(),
            revision: revisionArg,
            project: projectArg,
        },
        async ({ revision, path, old_str, new_str, project }, call) => {
            const p = await call.project(project);
            const { content, line } = await ws.strReplace(user, p.id, path, old_str, new_str, "agent", revision);
            await ws.activity(user, p.id, "str_replace", `${path}:${line}`);
            const end = line + new_str.split("\n").length - 1;
            return `Revision: ${revision + 1}\nEdited ${path}. Snippet:\n${numbered(content, Math.max(1, line - 3), end + 3)}`;
        },
    );

    tool(
        "insert",
        "Insert text after line insert_line of a project file (0 inserts at the top). Does not build.",
        {
            path: z.string().default("model.py"),
            insert_line: z.number().int(),
            new_str: z.string(),
            revision: revisionArg,
            project: projectArg,
        },
        async ({ revision, path, insert_line, new_str, project }, call) => {
            const p = await call.project(project);
            const { content, line } = await ws.insert(user, p.id, path, insert_line, new_str, "agent", revision);
            await ws.activity(user, p.id, "insert", `${path}:${line}`);
            const end = line + new_str.split("\n").length - 1;
            return `Revision: ${revision + 1}\nInserted into ${path}. Snippet:\n${numbered(content, Math.max(1, line - 3), end + 3)}`;
        },
    );

    tool(
        "create",
        "Create or overwrite a project file with file_text. Use for model.py rewrites or helper modules (e.g. parts.py, imported from model.py). Does not build.",
        {
            path: z.string().default("model.py"),
            file_text: z.string(),
            revision: revisionArg,
            project: projectArg,
        },
        async ({ revision, path, file_text, project }, call) => {
            const p = await call.project(project);
            await ws.writeFile(user, p.id, path, file_text, "agent", revision);
            await ws.activity(user, p.id, "create", path);
            return `Revision: ${revision + 1}\nWrote ${path} (${file_text.split("\n").length} lines).`;
        },
    );

    tool(
        "undo_edit",
        "Revert the last edit to a project file, when the user's own agents made it.",
        { path: z.string().default("model.py"), revision: revisionArg, project: projectArg },
        async ({ revision, path, project }, call) => {
            const p = await call.project(project);
            await ws.undoEdit(user, p.id, path, "agent", revision);
            await ws.activity(user, p.id, "undo_edit", path);
            return `Revision: ${revision + 1}\nReverted the last edit to ${path}.`;
        },
    );

    // -- build and versions ---------------------------------------------------

    tool(
        "build",
        "Run model.py, save a version if it succeeds, run checks.py and checks/*.py, and update the browser. Inspect structuredContent.checks for failed, missing or changed design checks even when CAD succeeded. Returns errors with line numbers; a headline (OK, OK with N warnings, CHECKS INCOMPLETE, PROBLEMS); each part checked in its print orientation (size, fits build volume, supports, thinnest wall, locations in model coordinates); reference parts (infill.ReferencePart: in the assembly checks, never printed); instances with position, rotation and bounds; a verdict per joint; the plates; parameters; and a 4-view render of the assembly (iso + orthographic front/top/right), plus plate 1 when it looks different. New versions include a short comparison and review URL in structuredContent.comparison. Call after each batch of edits.",
        {
            summary: z
                .string()
                .describe("One line describing what changed, like a commit message, e.g. 'Add M3 countersunk holes'. Shown in the version timeline."),
            render: z.boolean().default(true).describe("Include the 4-view render. Set false for quick iterations when only numbers matter."),
            project: projectArg,
        },
        async ({ summary, render, project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "build", summary);
            const outcome = await ws.build(user, p.id, summary, "agent");
            if (outcome.version?.requirements && (outcome.version.requirements.items.length || outcome.version.requirements.changes?.length))
                call.report(outcome.version.requirements);
            let summaryText = formatBuild(outcome);
            const seq = outcome.version?.seq;
            if (outcome.version && outcome.result.mesh && seq && seq > 1 && !outcome.unchanged) {
                try {
                    const delta = await ws.buildComparison(outcome.version, outcome.result.mesh);
                    const url = comparisonUrl(p.id, delta.from, delta.to);
                    summaryText += "\n\n" + describeComparison(delta, true) + "\nReview changes: " + url;
                    call.comparison({
                        from: delta.from,
                        to: seq,
                        url,
                        changedParts: delta.parts.map((part) => part.name),
                        changedParameters: delta.parameters.map((param) => param.name),
                        printingChanges: delta.printing.length,
                        regressions: delta.checks.filter((c) => c.regressed).map((c) => c.id),
                    });
                } catch (err) {
                    log.warn({ err }, "Build comparison unavailable");
                    summaryText += "\nComparison unavailable. Use compare_versions to retry.";
                }
            }
            return render ? withRender(summaryText, p.id, outcome) : summaryText;
        },
    );

    tool(
        "render",
        "Render a version (default: latest) as an image. Orthographic front/back/top/bottom/right/left views and a perspective iso view, labeled with dimensions and axes. layout: the assembly (default) or a print plate, with every copy in its print orientation. Options: section cut, overhang overlay (red), face highlights (yellow, other parts dimmed), part labels.",
        {
            layout: z
                .enum(["assembled", "plates"])
                .optional()
                .describe(
                    '"assembled" (default): instances where they go. "plates": a print plate as it will be printed; use with overhangs to check supports.',
                ),
            plate: z.number().int().min(1).optional().describe('Which plate (1-based) for layout "plates". Default 1.'),
            zoom: z
                .number()
                .min(0.25)
                .max(20)
                .optional()
                .describe(
                    "1 (default) fits the model, or the whole plate; 2 is twice as close, around the middle. Plates are packed around their center, so zooming in on a big plate shows small parts larger.",
                ),
            views: z
                .array(viewArg)
                .optional()
                .describe(
                    'Default: ["iso", "front", "top", "right"], or ["iso", "front", "bottom", "right"] with overhangs (they face down). One view renders larger.',
                ),
            section: z
                .object({ axis: z.enum(["x", "y", "z"]), offset: z.number() })
                .optional()
                .describe("Cut the model with a plane at axis = offset (mm). The cut faces the matching view: x → right, y → front, z → top."),
            overhangs: z.boolean().optional().describe("Paint overhangs steeper than the printer's limit red."),
            highlight: z
                .array(z.object({ part: z.string(), faces: z.array(z.number().int()).optional() }))
                .optional()
                .describe("Highlight parts, or faces by id (index into part.faces(), e.g. from query). Other parts are dimmed."),
            labels: z.boolean().optional().describe("Show part names."),
            link: z
                .string()
                .optional()
                .describe(
                    "An Infill link (…/l/<id>) the user pasted: renders the latest version from the view the link was made in, with its entities highlighted.",
                ),
            version: z.number().int().optional(),
            project: projectArg.optional().describe("Project id (or name). Required unless you pass link."),
        },
        async ({ layout, plate, zoom, views, section, overhangs, highlight, labels, link, version, project }, call) => {
            if (link) {
                const resolved = await ws.resolveLink(user, parseLinkId(link));
                call.touch(resolved.link.projectId);
                await ws.activity(user, resolved.link.projectId, "render", `link ${resolved.link.id}`);
                return [await renderLink(resolved), { type: "text", text: `v${resolved.latest.seq} from the link's view, ${resolved.link.label} highlighted` }];
            }
            if (!project) throw new UserFacingError("Pass project (or link).");
            const p = await call.project(project);
            const v = await ws.version(p.id, version);
            const plates = Math.max(1, v.plates.length);
            const onPlate = layout === "plates" || plate !== undefined;
            const index = plate ?? 1;
            if (onPlate && index > plates) throw new UserFacingError(`There is no plate ${index}; v${v.seq} has ${plates} plate${plates === 1 ? "" : "s"}.`);
            await ws.activity(user, p.id, "render", [onPlate ? `plate ${index}` : "", ...(views ?? ["all views"])].filter(Boolean).join(", "));
            const display: DisplayOptions = { section: section ?? null, overhangs, highlight, labels, overhangDeg: v.profile.maxOverhangDeg };
            const chosen = (views ?? (overhangs ? ["iso", "front", "bottom", "right"] : undefined)) as ViewName[] | undefined;
            const single = chosen?.length === 1;
            const png = await renderer.render({
                projectId: p.id,
                seq: v.seq,
                views: chosen,
                display,
                tile: single ? [900, 675] : undefined,
                layout: onPlate ? { kind: "plate", index } : { kind: "assembled" },
                zoom,
            });
            const caption = [
                `v${v.seq} "${v.summary}"`,
                onPlate ? `plate ${index} of ${plates}${v.plates[index - 1] ? ` (${v.plates[index - 1]!.material})` : ""}, in print orientation` : "assembled",
                section ? `section ${section.axis} = ${section.offset} mm` : "",
                overhangs ? "overhangs in red" : "",
                zoom && zoom !== 1 ? `zoom ${zoom}×` : "",
            ]
                .filter(Boolean)
                .join(" · ");
            return [image(png), { type: "text", text: caption }];
        },
    );

    tool(
        "query",
        "Run Python against a version (default: latest build) and return printed output plus the value of the last expression. Available: parts (name → shape as modeled), instances (name → shape placed in the assembly), printed (name → shape in print orientation; no reference parts), assembly (what model() returned), the model's own functions and constants, all of build123d, interference(a, b), distance(a, b), clearance(fit), profile(). Use it to measure, check fits, try helpers and find face ids. Nothing is saved.",
        {
            code: z.string().describe("e.g. 'b = parts[\"Body\"]\\nb.faces().sort_by(Axis.Z)[-1].area'"),
            version: z.number().int().optional(),
            project: projectArg,
        },
        async ({ code, version, project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "query", code.split("\n")[0]!.slice(0, 60));
            return ws.query(user, p.id, code, version);
        },
    );

    tool(
        "changes_since",
        "Replay the edits of the user, of others the project is shared with, and of their agents, independently per client. Each says who made it (by). Omit after to start at the beginning. Up to 100 edits. Pass the returned cursor as after to continue.",
        { project: projectArg, after: z.string().optional() },
        async ({ project, after }, call) => {
            const p = await call.project(project);
            const { cursor, changes } = await ws.changesFor(user, p.id, after ?? "");
            return JSON.stringify({
                cursor,
                changes: changes.map(({ id, projectId, at, kind, text, who }) => ({ id, projectId, at, kind, by: who, text })),
            });
        },
    );
    tool(
        "compare_versions",
        "Review two saved versions without rebuilding. Defaults to latest vs its predecessor. Returns structuredContent.comparison with part, placement, parameter, printing and check deltas and a review URL. Set render=true for paired images at identical scale. Compare from the user's starting version after multiple iterations. For a comparison URL the user pastes (/p/<id>?from=N&to=M), pass that project id and both versions. It describes saved history. Check get_project before editing the current files.",
        {
            project: projectArg,
            from_version: z.number().int().positive().optional(),
            to_version: z.number().int().positive().optional(),
            render: z.boolean().default(false),
            views: z.array(viewArg).min(1).max(4).default(["iso", "front"]),
        },
        async ({ project, from_version, to_version, render, views }, call) => {
            const p = await call.project(project);
            const { delta, frame } = await ws.comparison(p.id, from_version, to_version);
            const url = comparisonUrl(p.id, delta.from, delta.to);
            call.comparison({ ...delta, url });
            const content: Content[] = [{ type: "text", text: describeComparison(delta) + "\nReview changes: " + url }];
            if (render) {
                try {
                    for (const seq of [delta.from, delta.to]) {
                        const png = await renderer.render({ projectId: p.id, seq, views, display: { frame } });
                        content.push({ type: "text", text: (seq === delta.from ? "Before" : "After") + " · v" + seq }, image(png));
                    }
                } catch (err) {
                    content.push({ type: "text", text: "Comparison render unavailable: " + String(err) });
                }
            }
            return content;
        },
    );
    tool(
        "list_versions",
        "List 50 saved versions, newest first. For older entries pass the last sequence as before.",
        { project: projectArg, before: z.number().int().positive().optional() },
        async ({ project, before }, call) => {
            const p = await call.project(project);
            const versions = await ws.versions(p.id, before);
            if (versions.length === 0) return before ? "No earlier versions." : "No versions yet. Call build.";
            return versions.map((v) => `v${v.seq} · ${madeBy(v, user)} · ${v.createdAt} · ${oneLine(v.summary)}`).join("\n");
        },
    );

    tool(
        "revert",
        "Restore the files of an earlier version and build them as a new version.",
        { version: z.number().int().describe("Version number, e.g. 3 for v3."), revision: revisionArg, project: projectArg },
        async ({ revision, version, project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "revert", `v${version}`);
            return `Revision: ${revision + 1}\n${formatBuild(await ws.revert(user, p.id, version, "agent", revision))}`;
        },
    );

    // -- links ------------------------------------------------------------------------

    tool(
        "resolve_link",
        `Resolve an Infill link the user pasted (${config.publicUrl}/l/<id>, often after a short description like 'Body · top face'). Returns the project, the version the link was made on, a description of each linked face/edge/vertex (type, normal or axis, size, area, center, bounding box, a query selector), where those entities are in the latest version (re-matched geometrically if the model changed since), and a render with them highlighted. Pass the project id it returns to the other tools. Call it before acting on a link.`,
        { url: z.string().describe(`The link, e.g. ${config.publicUrl}/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f (the pasted text around it is fine too).`) },
        async ({ url }, call) => {
            const resolved = await ws.resolveLink(user, parseLinkId(url));
            const { link } = resolved;
            call.touch(link.projectId);
            await ws.activity(user, link.projectId, "resolve_link", link.label);
            const text = formatLink(resolved);
            try {
                return [{ type: "text", text }, await renderLink(resolved)];
            } catch (err) {
                return `${text}\n(Render unavailable: ${err instanceof Error ? err.message : String(err)})`;
            }
        },
    );

    /** The latest version, from the link's camera when it has one, with the (re-matched) entities highlighted. */
    async function renderLink({ link, latest, matches }: ResolvedLink): Promise<Content> {
        const current = matches ? matches.flatMap((m) => (m.current ? [m.current] : [])) : link.entities;
        // Entities that couldn't be found are shown on the version the link was made on instead.
        const lost = matches?.some((m) => !m.current) ?? false;
        const seq = lost && current.length === 0 ? link.seq : latest.seq;
        const shown = seq === link.seq ? link.entities : current;
        const facingDown = shown.some((e) => (e.normal?.[2] ?? 0) < -0.5);
        const views: RenderView[] = [link.camera ? "user" : "iso", "front", facingDown ? "bottom" : "top", "right"];
        const png = await renderer.render({
            projectId: link.projectId,
            seq,
            views,
            camera: link.camera ?? undefined,
            display: { highlight: highlights(shown), labels: new Set(latest.parts.map((p) => p.name)).size > 1 },
        });
        return image(png);
    }

    // -- reference ----------------------------------------------------------------

    tool(
        "docs",
        "Reference material: build123d cheat sheet, the infill helpers, FDM printing design rules, silent pitfalls, checking designs with checks.py (topic checks), and how to inspect models. Call without a topic for the index.",
        { topic: z.enum(DOC_TOPICS).optional() },
        async ({ topic }) => (topic ? DOCS[topic] : docsIndex()),
    );

    tool(
        "get_printer_profile",
        "The printer, nozzle, material, fit clearances and print settings a project builds for, and which print qualities its printer has. Each project has its own; the user picks them in the browser, and set_print_settings changes the print settings. Without project: the user's default, which new projects start with.",
        { project: projectArg.optional() },
        async ({ project }, call) => describeProfile(project ? await ws.projectProfile((await call.project(project)).id) : await ws.defaultProfile(user)),
    );

    tool(
        "set_print_settings",
        "Set how a project prints: saved with it and written into the Bambu Studio file, so the user doesn't have to set it there. Call it when the design needs something other than the printer's standard preset, instead of only recommending settings in your answer. It sets all of them: anything you leave out goes back to the preset's own value, so leave out what doesn't matter. A built project is rebuilt as a new version; with unbuilt edits, the next build uses them.",
        {
            project: projectArg,
            quality: z
                .enum(["standard", "fine", "strong"])
                .describe(
                    "Which of the printer's presets: standard (0.2 mm layers) for most parts, fine (0.12 mm layers, slower) for thin details and smooth surfaces, strong (6 walls, more infill) for load-carrying parts over 6 mm thick. Thinner walls print solid with fewer loops, and faster: use walls instead. get_printer_profile has their names.",
                ),
            walls: PrintSettingsSchema.shape.walls.describe(
                "Wall loops, e.g. 4. More walls add strength better than more infill. Each is about 0.45 mm on both sides, so 3 fill a 3 mm wall and more do nothing there.",
            ),
            wall_type: PrintSettingsSchema.shape.wallType.describe(
                "arachne varies the line width, for walls and details that aren't a multiple of 0.4 mm. classic is the presets' own.",
            ),
            infill: PrintSettingsSchema.shape.infill.describe("Infill density in percent, e.g. 30."),
            infill_pattern: PrintSettingsSchema.shape.infillPattern.describe(
                "The presets' own is grid, and gyroid for fine. gyroid and cubic are about as strong in every direction. honeycomb is strong and slow. lightning only holds up the top surfaces: quick, for display pieces that carry no load. No effect at 0 or 100% infill.",
            ),
            brim: PrintSettingsSchema.shape.brim.describe(
                "true: always a brim, for tall or narrow parts that could come loose. false: never. Left out, Bambu Studio decides, and it often leaves tall parts without one.",
            ),
        },
        async ({ project, quality, walls, wall_type, infill, infill_pattern, brim }, call) => {
            const p = await call.project(project);
            const done = await ws.setPrintSettings(user, p.id, { quality, walls, wallType: wall_type, infill, infillPattern: infill_pattern, brim });
            await ws.activity(user, p.id, "set_print_settings", describePrintSettings(done.profile.print));
            return printSettingsText(done);
        },
    );

    tool(
        "estimate_print",
        "About how long a version (default: latest) takes to print and how much filament it uses, from slicing its plates. With compare, also with other print settings, to choose between them before set_print_settings: nothing is changed or rebuilt. Approximate, and without supports: good for comparing, and the user's slicer has the final numbers. Usually takes a few seconds per plate and setting.",
        {
            project: projectArg,
            version: z.number().int().optional(),
            plate: z.number().int().min(1).optional().describe("Only this plate (1-based). Default: all of them."),
            compare: z
                .array(
                    z.object({
                        quality: PrintSettingsSchema.shape.quality.default("standard"),
                        walls: PrintSettingsSchema.shape.walls,
                        wall_type: PrintSettingsSchema.shape.wallType,
                        infill: PrintSettingsSchema.shape.infill,
                        infill_pattern: PrintSettingsSchema.shape.infillPattern,
                        brim: PrintSettingsSchema.shape.brim,
                    }),
                )
                .max(4)
                .optional()
                .describe(
                    'Settings to compare with the version\'s own, as in set_print_settings: [{"quality": "strong"}, {"quality": "standard", "walls": 4}].',
                ),
        },
        async ({ project, version, plate, compare = [] }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "estimate_print", plate ? `plate ${plate}` : "");
            const v = await ws.version(p.id, version);
            const { printer, material } = v.profile;
            const all = [
                v.profile,
                ...compare.map(({ wall_type: wallType, infill_pattern: infillPattern, ...rest }) =>
                    makeProfile(printer.id, material.id, { ...rest, wallType, infillPattern }),
                ),
            ];
            const profiles = [...new Map(all.map((x) => [profileKey(x), x])).values()];
            const plates = plate ? [plate] : v.plates.map((x) => x.index);
            if (!plates.length) throw new UserFacingError(`v${v.seq} has nothing on a plate to estimate.`);
            // One deadline for all of it: what isn't there by then goes on, and is saved for the next call.
            const until = performance.now() + ESTIMATE_WAIT_MS;
            const rows = await Promise.all(
                profiles.map(async (x, i) => ({
                    print: x.print,
                    plates: await Promise.all(plates.map((n) => within(ws.estimate(v, n, i ? x.print : undefined), Math.max(0, until - performance.now())))),
                })),
            );
            return estimateText(v, plates, rows);
        },
    );

    // -- output ---------------------------------------------------------------

    tool(
        "export",
        "Export a version (default: latest) to a file. 3MF and STL hold one plate, laid out in print orientation (default plate 1); STEP holds the assembly as placed (or one plate with plate=n). Reference parts are in no export. For a Bambu printer the 3MF is a Bambu Studio project with the printer and filament preselected and the version's print settings applied (set_print_settings). Returns a download link that needs no sign-in and lasts a day: give it to the user, or fetch it.",
        {
            format: z.enum(["3mf", "stl", "step"]).default("3mf"),
            plate: z.number().int().min(1).optional().describe("Which plate (1-based). See the build output's Plates section."),
            version: z.number().int().optional(),
            parts: z.array(z.string()).optional().describe("Only these parts, one copy each. Default: everything on the plate."),
            project: projectArg,
        },
        async ({ format, plate, version, parts, project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "export", plate ? `${format}, plate ${plate}` : format);
            const out = await ws.export(user, p.id, format, version, parts, plate);
            return `Exported v${out.version} ${exportScope(out)} (${out.parts.join(", ")}), ${Math.round(out.bytes / 1024)} KB: ${out.url}${presetNote(out)}${tooBigNote(out)}${notPrintedNote(out)}`;
        },
    );

    tool(
        "open_in_slicer",
        "Export one plate of a version (default: latest version, plate 1) as 3MF, with a link that opens it in Bambu Studio on the user's computer, print settings applied. Give the user the link for their system.",
        {
            plate: z.number().int().min(1).optional(),
            version: z.number().int().optional(),
            parts: z.array(z.string()).optional(),
            project: projectArg,
        },
        async ({ plate, version, parts, project }, call) => {
            const p = await call.project(project);
            await ws.activity(user, p.id, "open_in_slicer", plate ? `Bambu Studio, plate ${plate}` : "Bambu Studio");
            const out = await ws.export(user, p.id, "3mf", version, parts, plate);
            return [
                `v${out.version} ${exportScope(out)} is ready for Bambu Studio.${presetNote(out)}${tooBigNote(out)}${notPrintedNote(out)} Give the user the link for their computer (it lasts a day):`,
                `- macOS: ${bambuStudioLink(out.url, "macos")}`,
                `- Windows or Linux: ${bambuStudioLink(out.url, "other")}`,
                `Bambu Studio downloads the file (it asks first whether to trust this site). The file itself: ${out.url}`,
            ].join("\n");
        },
    );

    /**
     * Append the standard 4-view render of the assembly to a successful build's text, plus plate 1 (iso and top)
     * when the plates look meaningfully different: a part prints in another orientation or an instance is rotated.
     * Rendering problems never fail a build.
     */
    async function withRender(text: string, projectId: string, outcome: BuildOutcome): Promise<Content[]> {
        if (!outcome.result.ok || !outcome.version) return [{ type: "text", text }];
        const r = outcome.result;
        try {
            const seq = outcome.version.seq;
            const labels = r.instances.length > 1 || r.parts.length > 1;
            const png = await renderer.render({ projectId, seq, display: { labels } });
            const out: Content[] = [{ type: "text", text }, image(png)];
            // Only what is on a plate can look different there: a rotated reference part isn't.
            const printed = new Map(printedParts(r.parts).map((p) => [p.name, p]));
            const differs = r.instances.some((i) => {
                const part = printed.get(i.part);
                return part !== undefined && (part.printDown !== "-Z" || i.rotation.some((a) => a !== 0));
            });
            if (differs && r.plates.length) {
                const plate = await renderer.render({ projectId, seq, views: ["iso", "top"], display: { labels }, layout: { kind: "plate", index: 1 } });
                const more = r.plates.length > 1 ? ` (of ${r.plates.length}; render(layout="plates", plate=n) for the others)` : "";
                out.push({ type: "text", text: `Plate 1${more}, every copy in its print orientation:` }, image(plate));
            }
            return out;
        } catch (err) {
            return [{ type: "text", text: `${text}\n(Render unavailable: ${err instanceof Error ? err.message : String(err)})` }];
        }
    }

    return server;
}

function highlights(entities: EntityDescriptor[]): NonNullable<DisplayOptions["highlight"]> {
    const byCopy = new Map<string, { part: string; instance?: string; faces: number[]; edges: number[]; vertices: number[] }>();
    for (const e of entities) {
        const key = `${e.part}\u0000${e.instance ?? ""}`;
        const h = byCopy.get(key) ?? { part: e.part, instance: e.instance, faces: [], edges: [], vertices: [] };
        (e.kind === "face" ? h.faces : e.kind === "edge" ? h.edges : h.vertices).push(e.id);
        byCopy.set(key, h);
    }
    return [...byCopy.values()];
}

/** Accepts a full link, pasted text containing one, or a bare id. */
export function parseLinkId(input: string): string {
    const m = input.match(/\/l\/([a-z0-9-]{4,36})(?![a-z0-9-])/i) ?? input.trim().match(/^([a-z0-9-]{4,36})$/i);
    if (!m) throw new UserFacingError(`"${input.slice(0, 80)}" is not an Infill link. Links look like ${config.publicUrl}/l/<id>.`);
    return m[1]!.toLowerCase();
}

/**
 * What changed since the agent's previous call, and who changed it: the user, someone the project is shared with (their
 * name in quotes), or their agent.
 */
function formatSinceLast(changes: SinceLast[]): string {
    const lines = changes.map((c) => {
        const [first, ...rest] = c.text.split("\n");
        return [`- ${c.who} ${first}`, ...rest.map((l) => `    ${l}`)].join("\n");
    });
    const edits = changes.some((c) => c.kind === "param" || c.kind === "code" || c.kind === "revert");
    const alone = changes.every((c) => c.who === "the user");
    const files = edits ? " (the project files changed; view them again before editing)" : "";
    const names = alone ? "" : ". Names in “” are other people the project is shared with, not the user";
    return `since_last: ${alone ? "the user" : "people"} changed things since your previous call${files}${names}:\n${lines.join("\n")}`;
}

/** Who made a version, as the agent acting for `user` says it: user or agent (theirs), or someone else by name. */
function madeBy(v: TimelineEntry, user: User): string {
    if (!v.by || v.by.id === user.id) return v.author;
    const name = otherPerson(v.by.name);
    return v.author === "agent" ? `${name}'s agent` : name;
}

function formatLink({ link, latest, matches }: ResolvedLink): string {
    const lines = [
        `Link ${link.id}: ${link.label}`,
        `Project "${link.projectName}" (id: ${link.projectId}). Made on v${link.seq}${latest.seq === link.seq ? " (the latest version)" : `; the latest version is v${latest.seq}`}.`,
        "",
    ];
    link.entities.forEach((e, i) => {
        const who = e.instance && e.instance !== e.part ? `${e.instance} (part ${e.part})` : e.part;
        lines.push(`${i + 1}. ${who} ${e.kind} ${e.id}${latest.seq === link.seq ? "" : ` (in v${link.seq})`}: ${e.label}`);
        lines.push(`   ${entityFacts(e)}`);
        const m: EntityMatch | null = matches?.[i] ?? null;
        if (!matches) lines.push(`   selector: ${e.selector}`);
        else if (!m || m.status === "missing" || !m.current)
            lines.push(`   in v${latest.seq}: NOT FOUND (${m?.note ?? "no match"}). The model changed; ask the user what they mean, or look at v${link.seq}.`);
        else {
            const c = m.current;
            const what = m.status === "same" ? m.note : `changed: ${m.note}`;
            lines.push(`   in v${latest.seq}: ${c.kind} ${c.id}, ${what}${m.ambiguous ? " (AMBIGUOUS: check the render)" : ""}`);
            if (m.status !== "same") lines.push(`   now: ${c.label}; ${entityFacts(c)}`);
            lines.push(`   selector (v${latest.seq}): ${c.selector}`);
        }
    });
    const lost = matches?.some((m) => !m.current) ?? false;
    const shownSeq = lost && !matches?.some((m) => m.current) ? link.seq : latest.seq;
    lines.push(
        "",
        `Image: v${shownSeq} with the linked entities in yellow${link.camera ? "; the first view is what the user was looking at when they made the link" : ""}.`,
        "Selectors run in query (parts[...] is available there); in model.py, select the same entity from your own variables.",
    );
    if (link.entities.some((e) => e.instance && e.instance !== e.part)) {
        lines.push("Coordinates are the part's own, as modeled, before its placement in the assembly (instances[...] in query has the placed shape).");
    }
    return lines.join("\n");
}

function entityFacts(e: EntityDescriptor): string {
    const v = (a: [number, number, number]) => `(${a.map(f).join(", ")})`;
    const facts = [`type ${e.type}`];
    if (e.normal) facts.push(`normal ${v(e.normal)}`);
    if (e.axis) facts.push(`${e.type === "line" ? "direction" : "axis"} ${v(e.axis)}`);
    if (e.radius !== undefined) facts.push(`radius ${f(e.radius)} mm`);
    if (e.area !== undefined) facts.push(`area ${f(e.area)} mm²`);
    if (e.length !== undefined) facts.push(`length ${f(e.length)} mm`);
    facts.push(`${e.kind === "vertex" ? "position" : "center"} ${v(e.center)}`);
    if (e.kind !== "vertex") facts.push(`bbox ${e.size.map(f).join(" × ")} mm from ${v(e.bboxMin)}`);
    if (e.adjacent) facts.push(`adjacent ${e.adjacent}`);
    return facts.join(" · ");
}

function image(png: Buffer): Content {
    return { type: "image", data: png.toString("base64"), mimeType: "image/png" };
}

// ---------------------------------------------------------------------------

function comparisonUrl(id: string, from: number, to: number) {
    return viewerUrl(id) + "?from=" + from + "&to=" + to;
}
export function viewerUrl(projectId: string): string {
    return `${config.publicUrl}/p/${projectId}`;
}

export function formatBuild(outcome: BuildOutcome): string {
    const { result, version, unchanged } = outcome;
    const lines: string[] = [];
    if (!result.ok) {
        const e = result.error;
        lines.push("Build FAILED. No version saved.");
        if (e) {
            lines.push(`${e.type}: ${e.message}`);
            if (e.line) lines.push(`at ${e.file ?? "model.py"} line ${e.line}: ${e.code ?? ""}`);
            if (e.traceback && e.type !== "SyntaxError" && e.type !== "InfillError") lines.push("", "Traceback:", e.traceback.trim());
        }
    } else if (unchanged && version) {
        lines.push(`Build OK. No changes since v${version.seq} "${version.summary}".`);
    } else if (version) {
        lines.push(`Build OK → v${version.seq} "${version.summary}" (${Math.round(result.durationMs)} ms)`);
    }
    if (result.ok) {
        lines.push(headline(result));
        if (version?.requirements && (version.requirements.items.length || version.requirements.changes?.length))
            lines.push(formatRequirements(version.requirements, true));
        if (version) {
            const p = version.profile;
            lines.push(
                `Printer: ${p.printer.name} · ${p.material.name} · ${p.nozzle} mm nozzle · prints ${describePrintSettings(p.print)} (${describeProcess(p)})`,
            );
        }
        lines.push(formatParts(result.parts));
        lines.push(...formatAssembly(result));
        if (result.params.length) {
            lines.push("Params: " + result.params.map((p) => `${p.name}=${p.value}${p.unit ? ` ${p.unit}` : ""}`).join(", "));
        }
        if (result.problems.length) lines.push(`Problems:\n${result.problems.map((w) => `- ${w}`).join("\n")}`);
        lines.push(result.warnings.length ? `Warnings:\n${result.warnings.map((w) => `- ${w}`).join("\n")}` : "Warnings: none");
    }
    if (result.stdout.trim()) lines.push(`stdout:\n${truncate(result.stdout.trim(), 2000)}`);
    return lines.join("\n");
}

/** "OK", "OK with 2 warnings" or "PROBLEMS: 1 problem, 2 warnings", then what the build contains. */
function headline(r: BuildOutcome["result"]): string {
    const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
    const incomplete =
        r.joints.some((j) => j.verdict === "inconclusive" || j.verdict === "skipped") || r.warnings.some((w) => w.includes("check inconclusive"));
    const status = r.problems.length
        ? `PROBLEMS: ${n(r.problems.length, "problem")}${r.warnings.length ? `, ${n(r.warnings.length, "warning")}` : ""}`
        : incomplete
          ? "CHECKS INCOMPLETE"
          : r.warnings.length
            ? `OK with ${n(r.warnings.length, "warning")}`
            : "OK";
    // The parts to print lead; a part of another kind is counted under its own name, so "2 parts" is always two prints.
    const printed = printedParts(r.parts).length;
    const contents = [n(printed, "part")];
    if (r.parts.length > printed) contents.push(n(r.parts.length - printed, "reference part"));
    if (r.instances.length) contents.push(n(r.instances.length, "instance"));
    if (r.joints.length) contents.push(n(r.joints.length, "joint"));
    if (r.plates.length) contents.push(n(r.plates.length, "plate"));
    return `${status} · ${contents.join(", ")}`;
}

/** The printed parts with what their print checks found, then the parts that aren't printed, which have none. */
function formatParts(parts: PartSummary[]): string {
    const printed = printedParts(parts);
    const materials = new Set(printed.map((p) => p.material));
    const blocks = [
        printed.length
            ? "Parts (checked in print orientation; locations are model coordinates):\n" + printed.map((p) => formatPart(p, materials.size > 1)).join("\n")
            : "Parts: none",
    ];
    if (parts.length > printed.length) blocks.push(formatReferenceParts(parts.filter((p) => !isPrintedPart(p))));
    return blocks.join("\n");
}

function formatPart(p: PrintedPartSummary, showMaterial: boolean): string {
    const count = `×${p.count}${p.spares ? ` + ${p.spares} spare${p.spares === 1 ? "" : "s"}` : ""}`;
    const [x, y, z] = p.printSize;
    const facts = [
        `print_down ${p.printDown} → ${f(x)} × ${f(y)} × ${f(z)} mm as printed, fits build volume ${p.fitsBuildVolume ? "✓" : "✗"}`,
        `${(p.volume / 1000).toFixed(2)} cm³, ${p.solids} solid${p.solids === 1 ? "" : "s"}${p.valid ? "" : ", INVALID"}`,
    ];
    if (p.supports) {
        let supports = `overhang ${Math.round(p.overhangArea ?? 0)} mm², supports: ${p.supports}`;
        if (p.supports === "needed") supports += ` under ${Math.round(p.supportArea ?? 0)} mm² (see warnings)`;
        if (p.supports === "optional") supports += ` (mild, steepest ${p.steepest}°: ${p.supportsAt})`;
        if (p.narrowOverhangs)
            supports += `; ${p.narrowOverhangs} narrow overhang${p.narrowOverhangs === 1 ? "" : "s"} that bridge (≤ ${p.narrowWidth} mm wide)`;
        facts.push(supports);
    }
    if (p.thinnestWall != null) facts.push(`thinnest wall ${p.thinnestWall.toFixed(2)} mm (min ${(p.minWall ?? 0.8).toFixed(2)})`);
    if (showMaterial) facts.push(p.material);
    if (p.source) facts.push("defined at " + p.source.file + ":" + p.source.line);
    return `- ${p.name} ${count}: ${facts.join("; ")}`;
}

/** What the design fits around: its size and where it is defined, and that nothing about printing applies to it. */
function formatReferenceParts(parts: PartSummary[]): string {
    const lines = parts.map((p) => {
        const facts = [`${p.size.map(f).join(" × ")} mm as modeled`, `${(p.volume / 1000).toFixed(2)} cm³`];
        if (p.source) facts.push("defined at " + p.source.file + ":" + p.source.line);
        return `- ${p.name} ×${p.count}: ${facts.join("; ")}`;
    });
    return "Reference parts (not printed: no print checks, plates or exports; overlaps and joints with them are checked):\n" + lines.join("\n");
}

function formatAssembly(r: BuildOutcome["result"]): string[] {
    const lines: string[] = [];
    const kinds = new Map(r.parts.map((p) => [p.name, p.kind]));
    if (r.instances.length) {
        lines.push(`Instances (assembled${r.assembly ? ` "${r.assembly.name}"` : ""}):`);
        for (const i of r.instances) {
            const at = `at (${i.position.map(f).join(", ")})`;
            const rot = i.rotation.some((a) => a !== 0) ? `, rotated (${i.rotation.map(f).join(", ")})°` : "";
            const occ = ["x", "y", "z"].map((axis, k) => `${axis} ${f(i.boundsMin[k]!)}..${f(i.boundsMax[k]!)}`).join(", ");
            const kind = kinds.get(i.part) ?? "printed";
            const of = [i.name === i.part ? "" : i.part, kind === "printed" ? "" : kind].filter(Boolean).join(", ");
            lines.push(`- ${i.name}${of ? ` (${of})` : ""} ${at}${rot}; occupies ${occ}`);
        }
    }
    if (r.joints.length) {
        lines.push("Joints:");
        for (const j of r.joints) lines.push(`- ${j.a} ↔ ${j.b} (${j.kind}): ${j.state}`);
    }
    if (r.plates.length) {
        lines.push(`Plates: ${r.plates.length}`);
        for (const p of r.plates) {
            lines.push(`- Plate ${p.index} (${p.material}): ${p.items.map((it) => (it.count > 1 ? `${it.part} ×${it.count}` : it.part)).join(", ")}`);
        }
    }
    return lines;
}

function exportScope(out: ExportResult): string {
    if (out.plate === null) return "assembled";
    return out.plates > 1 ? `plate ${out.plate} of ${out.plates}` : "plate 1";
}

/** Parts a plate export left off, so the agent doesn't hand over a plate without them unawares. */
function tooBigNote(out: { tooBig: string[]; profile: PrinterProfile }): string {
    if (!out.tooBig.length) return "";
    return ` NOT on the plate: ${out.tooBig.join(", ")}, too big for the ${out.profile.printer.name}'s build volume (see the version's problems).`;
}

/** The version's parts that aren't printed, so nobody looks for them in the file. */
function notPrintedNote(out: { notPrinted: string[] }): string {
    return out.notPrinted.length ? ` Not exported (reference part${out.notPrinted.length === 1 ? "" : "s"}): ${out.notPrinted.join(", ")}.` : "";
}

/** What set_print_settings did, from what holds now: which version has which settings, not which were asked for. */
function printSettingsText({ before, profile, changed, outcome, failure, now, latest }: PrintSettingsOutcome): string {
    const label = describePrintSettings(profile.print);
    const preset = `${label} → ${describeProcess(profile)} in Bambu Studio, on the ${profile.printer.name}`;
    const lines = [changed ? `Print settings: ${preset}. Before: ${describePrintSettings(before.print)}.` : `Print settings are already ${preset}.`];
    const built = outcome?.version ?? null;
    const overtaken = profileKey(now) !== profileKey(profile);
    if (overtaken)
        lines.push(
            `But they were changed again since: the project is now set to ${describePrintSettings(now.print)} on the ${now.printer.name}, ${now.material.name}.`,
        );
    if (failure !== null)
        lines.push(
            `${changed ? "Saved with the project, but the" : "The"} rebuild FAILED, so ${latest ? `v${latest.seq} still has ${describePrintSettings(latest.profile.print)}` : "no version has them"}: ${failure} Fix that and call build, or call this again to retry.`,
        );
    else if (built)
        lines.push(
            built.profileKey === profileKey(profile)
                ? `Rebuilt → v${built.seq}, which has them. ${headline(outcome!.result)}`
                : `Rebuilt → v${built.seq}, which has ${describePrintSettings(built.profile.print)}, not ${label}. ${headline(outcome!.result)}`,
        );
    else if (latest?.profileKey === profileKey(profile)) lines.push(`v${latest.seq} has them.${changed ? "" : " Nothing changed."}`);
    else if (!overtaken) lines.push("The next build uses them, and exports take the settings of the version they export.");
    if (!carriesPrintSettings(profile)) lines.push(`${noPresetFor(profile)} Tell the user to set ${describeProcess(profile)} there.`);
    return lines.join("\n");
}

/** What a Bambu Studio file sets on top of its preset, read from what the worker wrote into it. */
function writtenOverrides(changed: Record<string, string>): string[] {
    const number = (key: string) => (changed[key] === undefined ? undefined : Number.parseInt(changed[key], 10));
    const { wall_generator: wallType, sparse_infill_pattern: pattern, brim_type: brim } = changed;
    return describeOverrides({
        walls: number("wall_loops"),
        wallType: wallType === "arachne" || wallType === "classic" ? wallType : undefined,
        infill: number("sparse_infill_density"),
        // Solid infill comes with a pattern of its own, which nobody picked.
        infillPattern: INFILL_PATTERNS.find((p) => p.id === pattern)?.id,
        brim: brim === undefined ? undefined : brim !== "no_brim",
    });
}

function presetNote(out: ExportResult & { name: string; version: number; profile: PrinterProfile; outdated: PrinterProfile | null }): string {
    if (!out.name.endsWith(".3mf")) return "";
    const s = out.slicer_presets;
    const set = writtenOverrides(s?.changed ?? {});
    const settings = s
        ? ` Bambu Studio project: ${s.printer}, ${s.process}${set.length ? ` with ${set.join(", ")}` : ""}, ${s.filament}.`
        : ` Plain 3MF (geometry only): no Bambu Studio presets were found for this printer and material, so the user has to set ${describeProcess(out.profile)} in the slicer.`;
    const now = out.outdated;
    return now
        ? `${settings} The project is now set to ${now.printer.name} · ${now.material.name} · ${describePrintSettings(now.print)}, which v${out.version} was built before: call build and export again to print with that.`
        : settings;
}

type EstimateRow = { print: PrintSettings; plates: (PrintEstimate | null | undefined)[] };

/** What a version's plates take to print, with its own settings first and then each it's compared with. */
function estimateText(v: { seq: number; profile: PrinterProfile }, plates: number[], rows: EstimateRow[]): string {
    const { printer, material } = v.profile;
    const total = (row: EstimateRow) => {
        let [seconds, grams] = [0, 0];
        for (const e of row.plates) {
            if (!e || "none" in e) return null;
            seconds += e.seconds;
            grams += e.grams;
        }
        return { seconds, grams };
    };
    const takes = (e: { seconds: number; grams: number }) => `about ${formatPrintTime(e.seconds)}, ${formatFilament(e.grams)}`;
    const signed = (n: number, format: (n: number) => string) => `${n < 0 ? "−" : "+"}${format(Math.abs(n))}`;
    const own = total(rows[0]!);
    const lines = [`v${v.seq}, ${plates.length === 1 ? `plate ${plates[0]}` : `${plates.length} plates in all`}, on the ${printer.name} in ${material.name}:`];
    rows.forEach((row, i) => {
        const label = `- ${describePrintSettings(row.print)}${i ? "" : " (as built)"}: `;
        const t = total(row);
        if (t) {
            const more = i && own ? ` (${signed(t.seconds - own.seconds, formatPrintTime)}, ${signed(t.grams - own.grams, formatFilament)})` : "";
            lines.push(label + takes(t) + more);
        }
        if (t && (plates.length === 1 || i)) return;
        // Per plate: for the version's own settings, and where a plate has no estimate.
        row.plates.forEach((e, k) => {
            const what = !e
                ? "not worked out yet, call this again in a moment"
                : "none" in e
                  ? `no estimate. ${oneLine(noEstimate(e, material.name))}`
                  : takes(e);
            lines.push(plates.length === 1 ? label + what : `${t || k ? "" : `${label.trimEnd()}\n`}  - plate ${plates[k]}: ${what}`);
        });
    });
    lines.push("Approximate, without supports. The slicer on the user's computer has the final numbers.");
    return lines.join("\n");
}

function f(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function truncate(s: string, max: number): string {
    return s.length > max ? `[CUT OFF: the first ${max} of ${s.length} characters]\n${s.slice(0, max)}` : s;
}

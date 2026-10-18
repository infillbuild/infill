import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { describeProfile, type EntityDescriptor, type EntityMatch, type ProjectSummary } from "@partsmith/schemas";
import type { DisplayOptions, RenderView, ViewName } from "@partsmith/scene";
import { config } from "./config.ts";
import { DOC_TOPICS, DOCS, docsIndex } from "./docs.ts";
import { events } from "./events.ts";
import { MCP_INSTRUCTIONS } from "./instructions.ts";
import type { AgentRenderer } from "./renderer.ts";
import type { ChangeRecord } from "./store.ts";
import { numbered, UserFacingError, type BuildOutcome, type ResolvedLink, type Workspace } from "./workspace.ts";

type Content = CallToolResult["content"][number];

const viewArg = z.enum(["iso", "front", "top", "right", "bottom"]);

/**
 * Per-MCP-session state. The agent picks its project explicitly; it never follows the UI.
 * `cursor` is the last human change this session has been told about (see since_last).
 */
type Session = { projectId: string | null; cursor: number };

const projectArg = z
  .string()
  .optional()
  .describe("Project id or name. Defaults to the project opened in this session with open_project or create_project.");

export function createMcpServer(ws: Workspace, renderer: AgentRenderer): McpServer {
  const server = new McpServer({ name: "partsmith", version: "0.1.0" }, { instructions: MCP_INSTRUCTIONS });
  const session: Session = { projectId: null, cursor: ws.latestChangeId() };

  const current = (ref?: string): ProjectSummary => {
    if (ref) return ws.resolveProject(ref);
    if (!session.projectId) throw new UserFacingError("No project selected. Call open_project or create_project first.");
    return ws.resolveProject(session.projectId);
  };

  /** Tools return text, or text plus images. */
  const tool = <Shape extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: Shape,
    run: (args: z.infer<z.ZodObject<Shape>>) => Promise<string | Content[]> | string | Content[],
  ) => {
    server.registerTool(name, { description, inputSchema: shape }, (async (args: z.infer<z.ZodObject<Shape>>): Promise<CallToolResult> => {
      let result: CallToolResult;
      try {
        const out = await run(args);
        result = { content: typeof out === "string" ? [{ type: "text", text: out }] : out };
      } catch (err) {
        const message = err instanceof UserFacingError ? err.message : `Internal error: ${err instanceof Error ? err.message : String(err)}`;
        if (!(err instanceof UserFacingError)) console.error(`[mcp] ${name} failed`, err);
        result = { content: [{ type: "text", text: message }], isError: true };
      }
      // Every result carries what the human changed since the agent's previous call.
      const since = ws.changesSince(session.cursor, session.projectId);
      session.cursor = Math.max(session.cursor, ws.latestChangeId());
      if (since.length) result.content.unshift({ type: "text", text: formatSinceLast(since) });
      return result;
    }) as never);
  };

  // -- projects -------------------------------------------------------------

  tool("list_projects", "List all Partsmith projects with their latest version.", {}, () => {
    const projects = ws.listProjects();
    if (projects.length === 0) return "No projects yet. Create one with create_project.";
    return projects
      .map((p) => `- ${p.name} (id: ${p.id}) · ${p.latestVersion ? `v${p.latestVersion}` : "no build yet"} · updated ${p.updatedAt}`)
      .join("\n");
  });

  tool(
    "create_project",
    "Create a project and open it in this session (the browser switches to it). Pass `model` to start from your own model.py; otherwise a small starter model is used. Builds immediately.",
    {
      name: z.string().describe("Human-readable project name, e.g. 'Pipe bracket 32 mm'."),
      model: z.string().optional().describe("Full contents of model.py."),
    },
    async ({ name, model }) => {
      const project = ws.createProject(name, model);
      session.projectId = project.id;
      ws.focus(project.id);
      events.activity(project.id, "create_project", name);
      const outcome = await ws.build(project.id, model ? "Initial model" : "Starter model", "agent");
      const text = `Created project "${project.name}" (id: ${project.id}). Viewer: ${viewerUrl(project.id)}\n\n${formatBuild(outcome)}`;
      return withRender(text, project.id, outcome);
    },
  );

  tool(
    "open_project",
    "Open an existing project in this session. The browser switches to it.",
    { project: z.string().describe("Project id or name.") },
    ({ project }) => {
      const p = ws.resolveProject(project);
      session.projectId = p.id;
      ws.focus(p.id);
      events.activity(p.id, "open_project", p.name);
      const files = Object.keys(ws.files(p.id));
      const latest = p.latestVersion ? ws.version(p.id) : null;
      const lines = [`Opened "${p.name}" (id: ${p.id}). Viewer: ${viewerUrl(p.id)}`, `Files: ${files.join(", ")}`];
      if (latest) {
        lines.push(`Latest version: v${latest.seq} "${latest.summary}"`);
        lines.push(formatParts(latest.parts));
      } else lines.push("No successful build yet.");
      return lines.join("\n");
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
    ({ path, view_range, project }) => {
      const p = current(project);
      if (path === "/" || path === "." || path === "") return Object.keys(ws.files(p.id)).join("\n") || "(no files)";
      const content = ws.readFile(p.id, path);
      if (!view_range) return numbered(content);
      const [start, end] = view_range;
      return numbered(content, start, end === -1 ? undefined : end);
    },
  );

  tool(
    "str_replace",
    "Replace one exact occurrence of old_str with new_str in a project file. old_str must match exactly (including whitespace) and be unique. Does not build.",
    {
      path: z.string().default("model.py"),
      old_str: z.string(),
      new_str: z.string(),
      project: projectArg,
    },
    ({ path, old_str, new_str, project }) => {
      const p = current(project);
      const { content, line } = ws.strReplace(p.id, path, old_str, new_str, "agent");
      events.activity(p.id, "str_replace", `${path}:${line}`);
      const end = line + new_str.split("\n").length - 1;
      return `Edited ${path}. Snippet:\n${numbered(content, Math.max(1, line - 3), end + 3)}`;
    },
  );

  tool(
    "insert",
    "Insert text after line insert_line of a project file (0 inserts at the top). Does not build.",
    {
      path: z.string().default("model.py"),
      insert_line: z.number().int(),
      new_str: z.string(),
      project: projectArg,
    },
    ({ path, insert_line, new_str, project }) => {
      const p = current(project);
      const { content, line } = ws.insert(p.id, path, insert_line, new_str, "agent");
      events.activity(p.id, "insert", `${path}:${line}`);
      const end = line + new_str.split("\n").length - 1;
      return `Inserted into ${path}. Snippet:\n${numbered(content, Math.max(1, line - 3), end + 3)}`;
    },
  );

  tool(
    "create",
    "Create or overwrite a project file with file_text. Use for model.py rewrites or helper modules (e.g. parts.py, imported from model.py). Does not build.",
    {
      path: z.string().default("model.py"),
      file_text: z.string(),
      project: projectArg,
    },
    ({ path, file_text, project }) => {
      const p = current(project);
      ws.writeFile(p.id, path, file_text, "agent");
      events.activity(p.id, "create", path);
      return `Wrote ${path} (${file_text.split("\n").length} lines).`;
    },
  );

  tool(
    "undo_edit",
    "Revert the last edit to a project file.",
    { path: z.string().default("model.py"), project: projectArg },
    ({ path, project }) => {
      const p = current(project);
      ws.undoEdit(p.id, path, "agent");
      events.activity(p.id, "undo_edit", path);
      return `Reverted the last edit to ${path}.`;
    },
  );

  // -- build and versions ---------------------------------------------------

  tool(
    "build",
    "Run model.py, save a version if it succeeds, and update the browser. Returns errors with line numbers, part sizes, volumes, solid counts, parameters, printability warnings (overhangs, thin walls, plate fit) and a 4-view render (iso + orthographic front/top/right). Call after each batch of edits.",
    {
      summary: z.string().describe("One line describing what changed, like a commit message, e.g. 'Add M3 countersunk holes'. Shown in the version timeline."),
      render: z.boolean().default(true).describe("Include the 4-view render. Set false for quick iterations when only numbers matter."),
      project: projectArg,
    },
    async ({ summary, render, project }) => {
      const p = current(project);
      events.activity(p.id, "build", summary);
      const outcome = await ws.build(p.id, summary, "agent");
      return render ? withRender(formatBuild(outcome), p.id, outcome) : formatBuild(outcome);
    },
  );

  tool(
    "render",
    "Render a version (default: latest) as an image. Orthographic front/top/right views and a perspective iso view, labeled with dimensions and axes. Options: section cut, overhang overlay (red), face highlights (yellow, other parts dimmed), part labels.",
    {
      views: z
        .array(viewArg)
        .optional()
        .describe('Default: ["iso", "front", "top", "right"], or ["iso", "front", "bottom", "right"] with overhangs (they face down). One view renders larger.'),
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
        .describe("A Partsmith link (…/l/<id>) the user pasted: renders the latest version from the view the link was made in, with its entities highlighted."),
      version: z.number().int().optional(),
      project: projectArg,
    },
    async ({ views, section, overhangs, highlight, labels, link, version, project }) => {
      if (link) {
        const resolved = await ws.resolveLink(parseLinkId(link));
        events.activity(resolved.link.projectId, "render", `link ${resolved.link.id}`);
        return [await renderLink(resolved), { type: "text", text: `v${resolved.latest.seq} from the link's view, ${resolved.link.label} highlighted` }];
      }
      const p = current(project);
      const v = ws.version(p.id, version);
      events.activity(p.id, "render", (views ?? ["all views"]).join(", "));
      const display: DisplayOptions = { section: section ?? null, overhangs, highlight, labels, overhangDeg: ws.profile().maxOverhangDeg };
      const chosen = (views ?? (overhangs ? ["iso", "front", "bottom", "right"] : undefined)) as ViewName[] | undefined;
      const single = chosen?.length === 1;
      const png = await renderer.render({ projectId: p.id, seq: v.seq, views: chosen, display, tile: single ? [900, 675] : undefined });
      const caption = [`v${v.seq} "${v.summary}"`, section ? `section ${section.axis} = ${section.offset} mm` : "", overhangs ? "overhangs in red" : ""]
        .filter(Boolean)
        .join(" · ");
      return [image(png), { type: "text", text: caption }];
    },
  );

  tool(
    "query",
    "Run Python against the parts of a version (default: latest build) and return printed output plus the value of the last expression. Available: parts (dict name → shape), all of build123d, interference(a, b), distance(a, b), clearance(fit), profile(). Use it to measure, check fits and find face ids. Nothing is saved.",
    {
      code: z.string().describe('e.g. \'b = parts["Body"]\\nb.faces().sort_by(Axis.Z)[-1].area\''),
      version: z.number().int().optional(),
      project: projectArg,
    },
    async ({ code, version, project }) => {
      const p = current(project);
      events.activity(p.id, "query", code.split("\n")[0]!.slice(0, 60));
      return ws.query(p.id, code, version);
    },
  );

  tool("list_versions", "List saved versions of the project, newest first.", { project: projectArg }, ({ project }) => {
    const p = current(project);
    const versions = ws.versions(p.id);
    if (versions.length === 0) return "No versions yet. Call build.";
    return versions.map((v) => `v${v.seq} · ${v.author} · ${v.createdAt} · ${v.summary}`).join("\n");
  });

  tool(
    "revert",
    "Restore the files of an earlier version and build them as a new version.",
    { version: z.number().int().describe("Version number, e.g. 3 for v3."), project: projectArg },
    async ({ version, project }) => {
      const p = current(project);
      events.activity(p.id, "revert", `v${version}`);
      return formatBuild(await ws.revert(p.id, version, "agent"));
    },
  );

  // -- links ------------------------------------------------------------------------

  tool(
    "resolve_link",
    "Resolve a Partsmith link the user pasted (http://localhost:…/l/<id>, often after a short description like 'Body · top face'). Returns the project, the version the link was made on, a description of each linked face/edge/vertex (type, normal or axis, size, area, center, bounding box, a query selector), where those entities are in the latest version (re-matched geometrically if the model changed since), and a render with them highlighted. Opens the link's project in this session. Call it before acting on a link.",
    { url: z.string().describe("The link, e.g. http://localhost:7777/l/k3f9x2 (the pasted text around it is fine too).") },
    async ({ url }) => {
      const resolved = await ws.resolveLink(parseLinkId(url));
      const { link, latest } = resolved;
      const switched = session.projectId !== link.projectId;
      session.projectId = link.projectId;
      if (switched) ws.focus(link.projectId);
      events.activity(link.projectId, "resolve_link", link.label);
      const text = formatLink(resolved, switched);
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
    "Reference material: build123d cheat sheet, the partsmith helpers, FDM printing design rules, silent pitfalls, and how to inspect models. Call without a topic for the index.",
    { topic: z.enum(DOC_TOPICS).optional() },
    ({ topic }) => (topic ? DOCS[topic] : docsIndex()),
  );

  tool("get_printer_profile", "The active printer, nozzle, material and fit clearances. The user picks these in the browser.", {}, () =>
    describeProfile(ws.profile()),
  );

  // -- output ---------------------------------------------------------------

  tool(
    "export",
    "Export a version (default: latest) to a file for printing or CAD exchange. Returns the file path.",
    {
      format: z.enum(["3mf", "stl", "step"]).default("3mf"),
      version: z.number().int().optional(),
      parts: z.array(z.string()).optional().describe("Part names to include. Default: all parts."),
      project: projectArg,
    },
    async ({ format, version, parts, project }) => {
      const p = current(project);
      events.activity(p.id, "export", format);
      const out = await ws.export(p.id, format, version, parts);
      return `Exported v${out.version} (${out.parts.join(", ")}) to ${out.path} (${Math.round(out.bytes / 1024)} KB).`;
    },
  );

  tool(
    "open_in_slicer",
    `Export a version (default: latest) as 3MF and open it in ${config.slicerApp}.`,
    {
      version: z.number().int().optional(),
      parts: z.array(z.string()).optional(),
      project: projectArg,
    },
    async ({ version, parts, project }) => {
      const p = current(project);
      events.activity(p.id, "open_in_slicer", config.slicerApp);
      const out = await ws.openInSlicer(p.id, version, parts);
      return `Opened v${out.version} in ${config.slicerApp} (${out.path}).`;
    },
  );

  /** Append the standard 4-view render to a successful build's text. Rendering problems never fail a build. */
  async function withRender(text: string, projectId: string, outcome: BuildOutcome): Promise<Content[]> {
    if (!outcome.result.ok || !outcome.version) return [{ type: "text", text }];
    try {
      const png = await renderer.render({ projectId, seq: outcome.version.seq, display: { labels: outcome.result.parts.length > 1 } });
      return [{ type: "text", text }, image(png)];
    } catch (err) {
      return [{ type: "text", text: `${text}\n(Render unavailable: ${err instanceof Error ? err.message : String(err)})` }];
    }
  }

  return server;
}

function highlights(entities: EntityDescriptor[]): NonNullable<DisplayOptions["highlight"]> {
  const byPart = new Map<string, { part: string; faces: number[]; edges: number[]; vertices: number[] }>();
  for (const e of entities) {
    const h = byPart.get(e.part) ?? { part: e.part, faces: [], edges: [], vertices: [] };
    (e.kind === "face" ? h.faces : e.kind === "edge" ? h.edges : h.vertices).push(e.id);
    byPart.set(e.part, h);
  }
  return [...byPart.values()];
}

/** Accepts a full link, pasted text containing one, or a bare id. */
export function parseLinkId(input: string): string {
  const m = input.match(/\/l\/([a-z0-9]{4,32})\b/i) ?? input.trim().match(/^([a-z0-9]{4,32})$/i);
  if (!m) throw new UserFacingError(`"${input.slice(0, 80)}" is not a Partsmith link. Links look like ${config.publicUrl}/l/k3f9x2.`);
  return m[1]!.toLowerCase();
}

function formatSinceLast(changes: ChangeRecord[]): string {
  const lines = changes.map((c) => {
    const [first, ...rest] = c.text.split("\n");
    return [`- user ${first}`, ...rest.map((l) => `    ${l}`)].join("\n");
  });
  const edits = changes.some((c) => c.kind !== "profile");
  return `since_last: the user changed things since your previous call${edits ? " (the project files changed; view them again before editing)" : ""}:\n${lines.join("\n")}`;
}

function formatLink({ link, latest, matches }: ResolvedLink, switched: boolean): string {
  const lines = [
    `Link ${link.id}: ${link.label}`,
    `Project "${link.projectName}" (id: ${link.projectId}). Made on v${link.seq}${latest.seq === link.seq ? " (the latest version)" : `; the latest version is v${latest.seq}`}.${switched ? " This session now works on this project." : ""}`,
    "",
  ];
  link.entities.forEach((e, i) => {
    lines.push(`${i + 1}. ${e.part} ${e.kind} ${e.id}${latest.seq === link.seq ? "" : ` (in v${link.seq})`}: ${e.label}`);
    lines.push(`   ${entityFacts(e)}`);
    const m: EntityMatch | null = matches?.[i] ?? null;
    if (!matches) lines.push(`   selector: ${e.selector}`);
    else if (!m || m.status === "missing" || !m.current) lines.push(`   in v${latest.seq}: NOT FOUND (${m?.note ?? "no match"}). The model changed; ask the user what they mean, or look at v${link.seq}.`);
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
      if (e.traceback && e.type !== "SyntaxError") lines.push("", "Traceback:", e.traceback.trim());
    }
  } else if (unchanged && version) {
    lines.push(`Build OK. No changes since v${version.seq} "${version.summary}".`);
  } else if (version) {
    lines.push(`Build OK → v${version.seq} "${version.summary}" (${Math.round(result.durationMs)} ms)`);
  }
  if (result.ok && version?.profile) lines.push(`Printer: ${version.profile.printer.name} · ${version.profile.material.name} · ${version.profile.nozzle} mm nozzle`);
  if (result.ok) {
    lines.push(formatParts(result.parts));
    if (result.params.length) {
      lines.push("Params: " + result.params.map((p) => `${p.name}=${p.value}${p.unit ? ` ${p.unit}` : ""}`).join(", "));
    }
    lines.push(result.warnings.length ? `Warnings:\n${result.warnings.map((w) => `- ${w}`).join("\n")}` : "Warnings: none");
  }
  if (result.stdout.trim()) lines.push(`stdout:\n${truncate(result.stdout.trim(), 2000)}`);
  return lines.join("\n");
}

function formatParts(parts: BuildOutcome["result"]["parts"]): string {
  if (parts.length === 0) return "Parts: none";
  return (
    "Parts:\n" +
    parts
      .map((p) => {
        const [x, y, z] = p.size;
        const [mx, my, mz] = p.bboxMin;
        const checks = [
          p.thinnestWall != null ? `thinnest wall ${p.thinnestWall.toFixed(2)} mm` : "",
          p.overhangArea ? `overhang ${Math.round(p.overhangArea)} mm²` : "",
        ].filter(Boolean);
        return `- ${p.name}: ${f(x)} × ${f(y)} × ${f(z)} mm (min corner ${f(mx)}, ${f(my)}, ${f(mz)}), volume ${(p.volume / 1000).toFixed(2)} cm³, ${p.solids} solid${p.solids === 1 ? "" : "s"}, ${p.faces} faces${p.valid ? "" : ", INVALID"}${checks.length ? `, ${checks.join(", ")}` : ""}`;
      })
      .join("\n")
  );
}

function f(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s;
}

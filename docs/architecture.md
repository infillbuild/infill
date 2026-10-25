# Architecture Sketch and MVP Cut (v0.2)

Companion to [concept-brief.md](concept-brief.md). The helper library imported by model scripts is `infill` (`import infill`). Parts, assemblies and plates are specified in [design-parts-assemblies-plates.md](design-parts-assemblies-plates.md).

## 1. System overview

```
 MCP clients (Claude Code, Cursor, …)              Browser app (TypeScript)
 later: built-in agent, same tools                          │
            │  MCP over Streamable HTTP                     │  REST + WebSocket
            ▼                                               ▼
┌──────────────────────── App server (TypeScript / Node) ─────────────────────────┐
│  MCP endpoint · REST API · WebSocket events                                     │
│  Workspace service: projects, files, params, requirements, references,          │
│                     links, versions                                             │
│  Store: SQLite + blobs            (hosted: Postgres + object storage)           │
│  Geometry client: worker pool, job routing, restarts                            │
│  Agent renderer: headless Chromium + shared scene package → PNG                 │
└────────────────────────────────────┬────────────────────────────────────────────┘
                                     │  RPC (JSON + binary mesh buffers)
                                     ▼
┌────────────── Geometry workers (Python sandbox, one per active project) ────────┐
│  build123d + infill   · runs model.py · keeps the last build in memory        │
│  tessellate · measure / query · printability · requirements ·                   │
│  link descriptors · export 3MF/STEP/STL                                         │
│  No access to the store or network: files go in, results come out.              │
└─────────────────────────────────────────────────────────────────────────────────┘
```

**The two zones:**

- **TypeScript server (trusted).** It owns all state and never runs agent-written code.
- **Python workers (untrusted).** They run the model scripts and do everything that needs real B-rep geometry, but hold no state worth protecting.

That boundary is the same one the hosted version needs for sandboxing, so local and hosted differ only in how strongly the workers are isolated.

**Who draws what:** Python computes geometry (meshes, measurements, checks). TypeScript draws everything, for you and for the agent, with the same code (see _Shared scene package_ below).

## 2. Components

### Browser app (React + TypeScript, TanStack Start)

- **Stack:** TanStack Start (TanStack Router with file-based, typed routes, on Vite), TanStack Query for server data, Zustand for live and per-project UI state, React Hook Form with Zod for forms, the React Compiler. Code is split into `api/` (the only place that calls the server), `features/` (projects, profile, workbench) and `routes/` composing them.
- **Rendering:** the workbench routes (`/projects`, `/p/$projectId`, `/l/$linkId`) are client-only (`ssr: false`): three.js, Monaco and the WebSocket need the browser. Fastify serves the pages through Start's request handler (in development inside Vite's middleware stack, otherwise from the build), so public pages can be server-rendered later on the same origin.
- **Two levels:** `/projects` lists every project as a card (a client-rendered iso view of its latest version, its status, the agent marker); `/p/$projectId` is the full-screen editor. `/` opens the projects page.
- **URL state:** the version viewed (`?v=`) and the inspector tab (`?tab=inspect|history`) are in the URL.
- **Viewport:** a React wrapper around the shared scene package (below) that adds orbit controls, picking and the copy-link action.
- **Editor layout:** docked side panels with the stage between them, so what the camera frames is what is visible; only the tools float over it.
    - No top bar: the stage runs the full height between the panels
    - Left: on top the way back to the projects and the project; below, the model tree (parts and joints, or plates in Print mode), or the code (Monaco, editable) when toggled
    - Stage: the Model | Print switch (assembled or plates), the tool bar (select, measure, section, overhangs, code, hide panels) and the view gizmo
    - Right, Inspect: what is selected (part details, picked entities with copy link), or with nothing selected the parameters, the print check and the printer
    - Right, History: what the agent is doing now (live tool calls) and every version; the tab shows the version on screen
    - Right, top and bottom: the agent when it works here and Share (copies a link to the project); Export ("Open in Bambu Studio", 3MF, STL, STEP) at the bottom
- **Live updates:** events come over a WebSocket and invalidate the matching queries (data is otherwise never refetched); after a reconnect everything is refetched. When the agent builds, the viewport updates on its own. The browser never switches project for the agent: what's on screen is the user's, and the agent gives the user the viewer link.
- **Styling:** Tailwind CSS with shadcn/ui components, or a component layer modeled on shadcn where it doesn't fit (e.g. viewport overlays). Modern minimal, keyboard-first, dark and light themes.
- **Shared types:** shares TypeScript types and Zod schemas with the server (tool schemas, build results, events).

### Shared scene package (TypeScript + three.js)

One package draws the model, for both the browser viewport and the agent's renders.

- **Input:** build output (meshes with face/edge IDs, part colors) plus view options: camera, highlights, section plane, overlays (overhang heatmap, face labels, dimension callouts, diff colors).
- **Output:** a three.js scene. Plain three.js with no React, so it runs the same in a normal tab and in headless Chromium.
- **Every visual feature is built once.** You and the agent see the same colors and overlays, so "the red faces" means the same thing to both.
- **Agent preset:** four views (iso, front, top, right) in one image, face labels on, fixed lighting, strong edges.
- **Renderer-agnostic:** built-in materials and vertex colors only, no custom GLSL shaders. That keeps three.js's WebGPU renderer open as a later browser-free option.
- **Built in-house on plain three.js**, with no CAD viewer library, so the look is entirely ours:
    - camera-controls for smooth orbit, pan and zoom-to-fit
    - crisp B-rep edge lines from the worker's edge data, not lines derived from triangles
    - matte materials, soft environment lighting, and a build-plate ground with a contact shadow
    - picking via three.js raycasting, mapping triangles to face IDs
    - section planes via built-in clipping, with filled caps

### App server (TypeScript / Node)

- **HTTP framework:** Fastify, for everything:
    - REST API for the browser
    - WebSocket events via `@fastify/websocket`
    - serving the web app: pages through TanStack Start's request handler, the client build via `@fastify/static`
- **MCP endpoint:** official MCP TypeScript SDK with the Streamable HTTP transport in stateless mode (no `Mcp-Session-Id`; a fresh server per POST, as in the 2026-07-28 spec), mounted as a Fastify route (the transport takes Node's raw request/response, so the route hands over `request.raw` / `reply.raw`).
- **Schemas:** Zod, which the MCP SDK already uses for tool inputs. Reuse it for Fastify validation (`fastify-type-provider-zod`) so tools, API and frontend share one set of schemas.
- **Workspace service:** projects, files, parameters, requirements, references, links and versions. All writes go through it, and each write emits an event to the browser.
- **Edit tools:** str_replace, insert, etc. are implemented here. They're plain text operations and never need Python.
- **Geometry client:**
    - starts and stops one Python worker per active project
    - sends it jobs and restarts it after crashes or timeouts (it rebuilds from the stored files)
    - applies time and memory limits
- **Store:** SQLite (e.g. better-sqlite3 or Drizzle) plus content-addressed blobs for file snapshots, meshes and thumbnails.
    - Local location: `~/Library/Application Support/<app>/`
    - Hosted later: Postgres + object storage behind the same interface
- **Agent renderer:** a headless Chromium (via Playwright), kept warm, that loads a minimal render page built from the shared scene package. It receives the cached meshes and view options, renders, and returns a PNG. It only ever loads this app's own page.
    - **Why a browser:** there's no mature browser-free option today. headless-gl only supports WebGL 1, which three.js dropped in r163. Running three.js's WebGPU renderer on Node's WebGPU bindings (Dawn) is experimental.
    - **Kept lightweight:** uses Playwright's headless shell build, or an installed Chrome.
    - **Swappable:** sits behind a small interface (`render(options) → PNG`), so a browser-free renderer can replace it later without touching the scene package.
- **Slicer handoff:** `open -a "Bambu Studio" file.3mf` locally.

### Geometry workers (Python sandbox)

A long-lived Python process per active project. build123d is already imported, so builds start fast, and the last build's shapes stay in memory so `query` and `check` don't rebuild. RPC methods:

| Method                                        | Does                                                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `build(files, param_overrides?)`              | Runs `model.py`. Returns parts, tessellated meshes with per-face/edge IDs, declared params, metrics, errors with line numbers |
| `query(code)`                                 | Runs read-only Python against the last build's parts and returns text                                                         |
| `check(profile, requirements)`                | Printability checks and requirement evaluation                                                                                |
| `describe(entity_ids)` / `match(descriptors)` | Turns picked faces and edges into stable descriptions for links, and finds them again after a rebuild                         |
| `set_param_default(name, value)`              | Rewrites the `param()` default in `model.py` with Python's own parser, so it's safe; returns the new file text                |
| `export(format, parts?)`                      | 3MF / STEP / STL bytes                                                                                                        |

- **Locally,** a worker is a subprocess with a timeout and a memory cap.
- **Hosted,** a worker is an isolated sandbox (container or microVM) with no network.

### Helper library `infill` (imported by model scripts, lives in the worker)

- **`infill.param()`, `infill.Part`, `part.at()`, `infill.Joint`, `infill.Assembly`:** parameters, printed parts with their print orientation, instances, joints. `model()` returns the assembly. This is the metadata layer, written as plain code. (`part(shape, name)` from before still works.)
- **`clearance("sliding" | "snug" | "press")` and `profile()`:** read the active printer and material profile, which the server passes in with each build.
- **Print-friendly helpers:**
    - chamfered base edge (against elephant's foot)
    - counterbored and countersunk holes
    - nut traps
    - teardrop holes
    - text emboss and engrave
- **Re-exports:** bd_warehouse threads and fasteners.

### Repository layout (monorepo)

```
apps/server       Fastify server: MCP, API, WebSocket, store, worker pool, agent renderer
apps/web          TanStack Start app (React, TanStack Router + Query, Tailwind, shadcn/ui)
packages/scene    shared three.js scene, used by apps/web and the agent renderer
packages/schemas  Zod schemas: tool inputs, build results, events
worker/           Python geometry worker + infill helper library
```

### One-command start

`npx <app>` starts the Node server. On first run it uses [uv](https://docs.astral.sh/uv/) to set up a pinned Python environment for the workers (uv can download Python itself), and Playwright to download Chromium for the agent renderer. It then serves the UI, opens the browser, and prints the `claude mcp add` line.

## 3. Project model

```
project
├── model.py            # build123d script, the source of truth for geometry
├── *.py                # optional helper modules
├── requirements        # structured list (text + optional automated check)
├── references/         # photos, imported STEP/STL/3MF
├── links               # immutable pointers to geometry (see §6)
├── settings            # printer + material profile selection
└── versions            # DAG of snapshots (linear in MVP, branches later)
```

### Script conventions

The script stays plain, runnable build123d:

```python
from build123d import *
import infill

width = infill.param("width", 60, unit="mm", min=20, max=200, doc="Outer width")
wall  = infill.param("wall", 2.4, unit="mm", min=1.2, max=6)
screw = infill.param("screw", "M3", choices=["M3", "M4"])

def body_shape():
    with BuildPart() as body:
        Box(width, 40, 20)
        ...
    return body.part

def model():
    body = infill.Part("Body", body_shape(), print_down="-Z", color="#4C8BF5")
    return infill.Assembly("Enclosure", [body])
```

### Parameters

- **While you drag a slider,** preview builds run with temporary overrides.
- **When you release it,** the worker rewrites the default in `model.py`, the server builds and saves a version authored by you.
- So the script stays the single source of truth, and the agent sees your change in the code.

### Requirements

Each requirement is text plus an optional check expression evaluated against the built parts, e.g. `parts["Body"].bbox.size.X <= 120`. They're evaluated on every build and shown as ✓/✗.

### Versions

- **Created on:** every successful build, and every committed human change (slider release, code save).
- **Each version stores:**
    - a file snapshot
    - the summary
    - author, parent, thumbnail and metrics
- **Failed builds** appear in the activity feed, not the timeline.

## 4. MCP tool API (MVP)

| Group                        | Tools                                                                                                                       | Notes                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project                      | `list_projects`, `create_project(name)`, `get_project(project)`                                                             | Every other tool takes `project` too: the server keeps no state per connection. The agent gives the user the viewer link.                                          |
| Edit (text editor semantics) | `view(path, range?)`, `str_replace(path, old, new)`, `insert(path, line, text)`, `create(path, content)`, `undo_edit(path)` | Mirrors Anthropic's text editor tool. Edits only change text; nothing runs until `build`.                                                                          |
| Build and inspect            | `build(summary)`, `render(views?, highlight?, section?, labels?, link?)`, `query(code)`                                     | Renders come from the shared scene package, so they look like your viewport. `render(link=…)` shows the view a link was made from.                                 |
| Context                      | `resolve_link(url)`, `list_references()`, `view_reference(name)`                                                            | `resolve_link` turns a link you pasted into its project, version, entity descriptions and a highlighted render. There is no implicit "current selection" (see §6). |
| Spec                         | `set_requirements(items)`                                                                                                   |                                                                                                                                                                    |
| Versions                     | `list_versions()`, `revert(version)`                                                                                        |                                                                                                                                                                    |
| Output                       | `export(format, parts?)`, `open_in_slicer(parts?)`                                                                          |                                                                                                                                                                    |
| Knowledge                    | `get_printer_profile()`, `docs(topic)`                                                                                      | build123d cheat sheet, `infill` helpers, printing design rules.                                                                                                    |

### What `build(summary)` is

The agent's "run it and show me" button.

**Why edits and builds are separate:**

- Edit tools only change the script's text.
- The agent often needs several edits before the script is runnable again, so it makes them and then calls `build` once.

**What a call does:**

1. Sends the current files to the Python worker, which runs the script.
2. Runs printability checks and requirements on the result.
3. If it succeeded, saves a new version, with `summary` as its timeline label ("Added M3 counterbores to mounting tabs"), like a commit message.
4. Pushes the new model to the browser.
5. Returns everything the agent needs to judge its work:

```
status:        ok | error
version:       v17                       (on success)
errors:        [{line, kernel_message, likely_cause}]
parts:         [{name, bbox, volume, valid_solid, face_count}]
printability:  [overhang > 45° on 3 faces (Body), wall 0.9 mm < 1.2 mm near (x,y,z), fits plate ✓]
requirements:  [✓ inner width 42.0 mm, ✗ total height 31.2 > 30]
since_last:    [user set wall 2.4 → 2.8, user edited model.py lines 12–18]
image:         4-view composite PNG (iso, front, top, right)
```

### Pushing context through tool results

MCP clients can't receive pushes from the server. Instead, every tool result carries a `since_last` block listing changes the human made to the project since the agent's previous call: parameter changes, code edits, reverts. The agent is editing those same files, so it has to know about them. Selections are deliberately left out (see §6).

### Server instructions

Workflow rules delivered through the MCP `instructions` field:

- build after each batch of edits
- when the user pastes a link, call `resolve_link` before acting on it
- state your assumptions
- verify requirements before reporting done
- use `clearance()` for fits

## 5. Key flows

**A. "Make a wall bracket for my 32 mm pipe, 3 mm screws."**

1. The agent asks only what it can't safely guess, then sets the requirements.
2. It creates `model.py`, then edits and calls `build` repeatedly; each build appears live in the browser.
3. It fixes problems until the requirements pass, then reports with its assumptions.
4. You click Open in Bambu Studio.

**B. "Make this face 2 mm thicker."**

1. You click a face and press ⌘L. The server stores a link record and copies it to your clipboard.
2. You paste it into Claude Code with your instruction. The agent calls `resolve_link`, edits and builds.

**C. Slider tweak.** Previews run while you drag. On release, the default is rewritten, a version is saved, and the agent sees it in `since_last`.

**D. Human code edit.**

- **When the agent is idle:** save in Monaco, which builds and saves a version.
- **While the agent is mid-change:** the editor is read-only with a Take over button.
- **Conflicts:** `str_replace` fails if the text changed underneath.

## 6. Links: how you point the agent at geometry

Clicking in the UI only selects things on screen. It never changes what an external agent sees. To point the agent at something, you hand it a **link** explicitly, the way Figma's remote MCP server works from copied layer links, not from the current selection.

**Rule:** neither follows the other implicitly. The agent names the project on every call, and the UI never switches project for the agent.

### Making and using a link

1. Select faces, edges, a region, a measurement or an annotation, then **Copy link** (⌘L or right-click).
2. The server stores an immutable link record and puts readable text plus a URL on the clipboard:
   `Body · top face (planar, +Z, 60×40 mm) http://localhost:7777/l/k3f9x2`
3. You paste it into Claude Code with your instruction ("make this 2 mm thicker").
4. The agent calls `resolve_link(url)` and gets the project, the version the link was made on, the entity descriptions, and a render with the entities highlighted.
5. Opening the URL in a browser shows the same thing highlighted. That's useful for sharing in the hosted version.

### Link record

```
id: k3f9x2 · project: bracket · version: v17
entities:
  - part: Body · type: planar face · normal: +Z · area: 2400 mm² · center: (0, 0, 20)
    bbox: 60×40 · adjacent: 4 side faces · selector hint: body.faces().sort_by(Axis.Z)[-1]
camera:      optional, the view the link was made from
annotation:  optional image, for drawings on the view
```

Entities are stored as descriptions, not raw IDs, because IDs change on every rebuild. If the model has changed since the link was made, the worker re-matches each entity in the current version and reports anything it couldn't find.

### Why links rather than implicit selection

- **Explicit:** the agent acts on what you handed it, not on whatever happens to be selected when it reads the state, which may have changed by then.
- **Several at once:** one message can carry several links ("make _this_ match _that_").
- **Not tied to one window:** works with several tabs, projects or agent sessions at once.
- **Stays in the conversation:** the link sits in the chat history, so it's still meaningful later.
- **Shareable:** the same mechanism works for sharing in the hosted version.

### Built-in agent (later)

Selecting something adds it to the message input as a chip automatically, because there the UI and the chat are the same surface. The chip is the same link record.

## 7. Local MVP vs hosted later

| Concern          | Local MVP                                       | Hosted later                                                          |
| ---------------- | ----------------------------------------------- | --------------------------------------------------------------------- |
| App server       | TypeScript, single user on localhost            | same code, multi-tenant, accounts                                     |
| Storage          | SQLite + local blobs                            | Postgres + object storage                                             |
| Geometry workers | local Python subprocesses (timeout, memory cap) | isolated sandboxes, no network, autoscaled                            |
| Agent renderer   | local headless Chromium                         | headless Chromium in containers, software rendering                   |
| Agent            | external via MCP                                | built-in agent (Claude API, text editor tool) + remote MCP with OAuth |
| Slicer handoff   | `open -a "Bambu Studio"`                        | deep link or download                                                 |
| Links            | `http://localhost:PORT/l/<id>`                  | shareable URL with access control                                     |

## 8. MVP feature cut

### MVP: a few weeks of evenings

- **Run it:**
    - [ ] One-command start (`npx <app>`, Python env via uv)
- **Projects and versions:**
    - [ ] Projects, workspace store, linear version timeline with revert
- **Agent loop:**
    - [ ] MCP tools from §4, including `since_last` and server instructions
    - [ ] Python workers: warm process per project, timeouts, restart, kernel error explanations
    - [ ] Shared scene package; agent renders via headless Chromium: multi-view, highlight, face labels, section
    - [ ] `docs` tool with build123d cheat sheet and printing design rules
- **Helper library and printing:**
    - [ ] `infill` helpers: `param`, `part`, `clearance`, `profile` + 4–5 print helpers + bd_warehouse
    - [ ] Printability checks: build-plate fit, overhang map, thin-wall warnings
    - [ ] Requirements checklist with automated checks
    - [ ] Printer profile: one Bambu printer, PLA + PETG clearances
- **Browser:**
    - [ ] Viewport: orbit, pick face/edge/vertex, copy link (⌘L), section plane, measure, overhang overlay
    - [ ] Panels: parameters (live preview), code (Monaco, take-over lock), requirements, printability, timeline, activity feed
- **Imports and output:**
    - [ ] Imports: STEP, STL/3MF as reference geometry, photos as references
    - [ ] Export 3MF/STEP/STL, open in Bambu Studio

### Next (v1.1)

- [ ] Draw or annotate on the view; region select
- [ ] Variants (branches) and visual diff
- [ ] Test-coupon helper and skill
- [ ] Feature list with geometry highlighting; dimension callouts

### Later

- [ ] Built-in agent
- [ ] Hosted version
- [ ] Memory across projects
- [ ] Post-print feedback loop
- [ ] Multi-color 3MF
- [ ] Mesh/SDF engine
- [ ] Technical-drawing imports
- [ ] Background slicing
- [ ] Sharing and remixing

### MVP success criteria

- **Three test parts** are designed with zero manual geometry edits and print with correct fit within two print iterations.
- **Suggested test parts:**
    - a wall bracket for a real object
    - a box with a sliding or snap-fit lid
    - a small architectural piece

## 9. Milestones

| #   | Goal                                                   | Contents                                                                                           | Output                                                      | Status                        |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| M0  | Spike: can agents write good build123d? (2–3 evenings) | Claude Code + plain build123d + a small render script, on the three test parts                     | Go/no-go, plus a list of what the tools and docs must cover | Done: go                      |
| M1  | Walking skeleton                                       | TS server, store, edit tools, `build` via one Python worker, live viewport, 3MF export             | First part printed through the app                          | Done (printing not yet tried) |
| M2  | Agent feedback quality                                 | Renders, `query`, error explanations, printability, `docs`, `infill` helpers, printer profile      | The agent fixes its own mistakes                            | Done, see notes below         |
| M3  | Human side                                             | Picking + copy links, parameters, code editor + lock, timeline, activity feed, measure and section | You can steer by pointing and tweaking                      | Done, see notes below         |
| M4  | Complete the MVP                                       | Imports, requirements, slicer handoff, visual polish                                               | MVP done                                                    |

### M2 implementation notes

How M2 was built, and where it differs from the plan above:

- **Renders.**
    - The server drives your installed Google Chrome through `playwright-core`, so no browser download is needed. It falls back to Playwright's Chromium, then software rendering (SwiftShader).
    - The render page (the web app's `/render` route) is built from the same scene package as the viewport. Renders happen synchronously into a canvas with `preserveDrawingBuffer`, so there is no wait-for-frame timing issue.
    - Front, top and right views are orthographic and annotated with dimensions and axis triads. Shadows are off in them, because a projected shadow reads as geometry.
    - A `bottom` view exists for overhangs: they face down, so top and side views never show them. `render(overhangs=true)` uses it automatically.
- **Overhang check** (worker, `checks.py`).
    - It works on the same tessellation the viewport shows. Triangles resting on the plate are ignored, with a 1° tolerance so 45° chamfers don't count.
    - Each flagged face is classified as narrow (strip ≤ 3 mm: small holes, grooves, lips; reported as "usually bridges") or major.
    - A fully overhanging face's strip width is estimated as 2 × area / perimeter, which handles U-shaped and annular faces correctly.
- **Thin-wall check.** Rays are cast inward from sample points. A hit only counts if it lands on a surface facing back toward the start (dot product < −0.7), which removes false readings at chamfers and fillets. (Sampling changed with assemblies; see below.)
- **Printer profile.**
    - Printer (A1 mini, A1, P1S, X1C, H2D) and material (PLA, PETG, ABS/ASA, TPU) are picked in the browser (the projects page and the editor's inspector).
    - Every build sends the profile to the worker, and each version records the profile it was built with.
    - Changing the profile makes the next build produce a new version even if the files are unchanged.
- **`query`** runs REPL-style: it returns printed output plus the value of a trailing expression. Shapes and lists of shapes are summarized with their bounding boxes.
- **`docs`** had five topics (eight since assemblies). `npm run check-docs` executes every code example through the worker.

### M3 implementation notes

How M3 was built, and where it differs from the plan above:

- **Picking** (scene package, `PartScene.pick`).
    - Vertices within 8 px of the pointer win over edges within 6 px, which win over the face under the pointer. Vertex positions are a new mesh field (`vertexPositions`); meshes stored before M3 lack it, so their vertices can't be picked.
    - Edges and vertices are matched in screen space, then checked for occlusion with a raycast, so hidden ones are never picked. Raycasting is brute force (no BVH); fine for the test parts, worth revisiting for very large meshes.
    - With a section active, cut-away geometry can't be picked, and clicking the cap gives a point on the section plane (no entity).
    - Click selects, shift- or ⌘-click adds, right-click opens a menu (copy link, clear, measure), Esc clears. Selected edges are drawn as thin tubes and vertices as dots, sized in screen pixels; highlights for the agent use the same yellow.
- **Links.**
    - The worker describes each picked entity (`entities.py`): type, label ("hole Ø4 mm (axis Z, 10 mm deep)", "top face (planar, +Z, 59 × 38.87 mm)"), center, a point on the entity, bounding box, area/length, normal or axis, radius, concave or convex, adjacent faces, and a selector that runs in `query`. The selector is the simplest form that is verified to select exactly that entity (`.sort_by(Axis.Z)[-1]`, `.filter_by(GeomType.CYLINDER).sort_by(Axis.X)[0]`), else nearest-center.
    - The server stores the descriptors plus the camera of the view the link was made in. The clipboard gets `Body · top face (planar, +Z, 60 × 40 mm) http://localhost:7777/l/k3f9x2`. When the browser refuses the clipboard (embedded browsers do), the link is shown in a field to copy by hand.
    - Matching after a rebuild scores candidates of the same type by position (in absolute terms or relative to the part's bounding box, whichever is closer, so a parametric resize still matches), size, radius and orientation. Results are `same`, `changed` (with what changed, e.g. "moved +2 mm in Z") or `missing`, and flag near-ties as ambiguous.
    - `resolve_link` returns the link's project id, which the agent passes to the other tools. Its render shows the latest version from the link's camera ("user's view") plus front, top (or bottom, for downward faces) and right; highlighted edges and vertices also show faintly through the model. `render(link=…)` gives the same image.
    - `/l/<id>` serves the app to browsers (the link's version, entities selected, from the link's camera) and the record to JSON clients.
- **Sliders.** Numeric params with min and max get a slider, others a field, choices a dropdown, booleans a checkbox. While dragging, preview builds run with overrides (one in flight, the latest value wins; they skip the overhang and thin-wall checks). On release, the worker rewrites the literal default with Python's `ast` (`params.py`, keeps int/float and quote style, refuses expressions and duplicate declarations) and the server builds a user version, e.g. "Set height 18.0 → 27.0 mm". The view doesn't re-frame during a preview.
- **Code editor.** Monaco is loaded on first use of the code panel (core API, editor features and the Python grammar only; one ~4 MB chunk). Saving (⌘S) sends each file with the text it was loaded from; the server refuses the save with 409 if the file changed since, and the editor offers keep mine / load theirs. Failed builds are marked on their line. The editor keeps unsaved edits while the panel is closed and warns before the page closes.
- **Edit lock.** The agent is mid-change while the working files differ from the latest version and the last edit was the agent's. Then the editor and sliders are read-only (the server answers 423), and the agent's edits stream into the editor live. Take over records the switch; the agent's unbuilt edits stay in the files.
- **since_last.** Human changes are stored as text in a `changes` table: param changes (with file and line), code edits (line ranges plus a short diff), reverts, take-overs and printer profile changes (global). The store keeps one cursor per project (`seen:<id>` in `state`), so it needs no MCP session; every tool result about a project, including errors, starts with the changes there since the agent's previous call on it. The first call on a project starts from that moment. Two agents on one project share the cursor, so only the first to call hears about a change; once there are accounts, the cursor becomes per user. Failed human builds are reported as such ("the build FAILED (NameError …), so no version was saved and the files contain the broken edit").
- **Measure and section.** Measure (M) snaps to vertices and the centers of circular edges (hole spacing), else to the surface or the section plane; it shows the distance in the scene and ΔX/ΔY/ΔZ in a panel. The section control picks the axis, moves the plane within the model's bounds and can flip which side is kept.
- **Timeline.** Older versions can be restored from the History tab or the "Viewing vN" bar; a restore is a user version and shows up in `since_last`.
- **Testing.** `INFILL_WEB_DIST` points the server at another build of the web app, so a test server can run a new UI while another server keeps serving the old one. `npm run smoke` drives links, previews, slider releases, code saves (including a stale one), the lock and a revert through the browser API, and checks what the agent sees. `npm run ui-smoke` drives the web app itself in headless Chrome.

### Parts, assemblies and plates: implementation notes

How [the design](design-parts-assemblies-plates.md) was built, and where it differs:

- **Worker modules.**
    - `design.py` normalizes a script into parts, instances and joints: `model()` → `infill.Assembly` (or one `infill.Part`), else the older `part()` calls (one instance each, printed as modeled), else top-level shapes. API misuse (an ambiguous joint end, duplicate names, a list returned) is reported like a model error, at the script line that created the object.
    - `printability.py` rotates each part so `print_down` faces the plate, centers it and drops it to z = 0. Overhangs are judged on the tessellation moved into that frame; walls are measured as modeled. Locations are reported in model coordinates with a description ("roof of a horizontal hole ⌀8 at x −20..20, z 14.9..16").
    - `assembly.py`: overlaps (problems), touching without a joint under 0.05 mm (warnings), and joints. Round fits pair a convex and a concave cylinder on the same axis that overlap along it; concave is decided from the face's outward normal, since face orientation alone is wrong for left-handed parametrizations (teardrop holes). Flat fits judge the smallest gap between facing planar faces, with resting contact reported separately. The hinge sweep moves `a` plus everything pressed, glued or screwed to it.
    - `plates.py`: shelf packing per material, 5 mm apart, long side along X, each plate's block centered on the plate.
    - Older scripts keep their old leniency: several solids in a part and overlaps are warnings, and contact without a joint isn't reported.
- **Thin walls.** Samples are spread evenly by area (large triangles are subdivided), then two finer passes search around the thinnest readings. The round-2 bridge deck now reads 10.30 mm (true 10.28; the old sampling said 12.85), and builds got slightly faster.
- **Mesh payload.** Part meshes stay in the part's modeled frame; `instances` and `plates` carry row-major 4 × 4 matrices. The scene bakes each placement into its own arrays, so picking, overlays, labels and section caps work unchanged in both layouts. Picks carry the instance name (`EntityRef.instance`); links and the selection panel name the instance ("Tile #2 · top face"). Entity coordinates stay the part's own.
- **Views.** The assembled view has an endless floor grid at z = 0 (a shader that fades with distance, fainter from below) and quiet overall width, depth and height guides on the sides facing the camera; agent renders leave the guides out. The plate view shows the plate with its size along two edges and frames the whole plate; `render(zoom=2)` gets closer.
- **Printer changes.** The printer and material sit on the projects page and in the editor's inspector; changing them goes through a dialog, then rebuilds the open project as a user version ("Rebuilt for Bambu Lab A1 mini · PLA"), so plates and clearances match the selection. It is reported in `since_last` and skipped while the agent has unbuilt edits.
- **Export.** 3MF and STL hold one plate (default plate 1); STEP holds the assembly as placed, or one plate. The browser exports the plate on screen. For a Bambu printer the 3MF is a Bambu Studio project: `worker/src/infill_worker/bambu.py` takes the printer, process and filament presets from the installed Bambu Studio's system profiles (or `INFILL_BAMBU_PROFILES`) and writes them flattened into `Metadata/project_settings.config`, so the project opens on those presets, unmodified. Without the profiles, or for a material Bambu has no preset for, it writes a plain 3MF.
- **`query`** gets the model's own module globals (helper functions, constants, `infill`), plus `instances`, `printed` and `assembly`.
- **Build render.** The assembly by default; plate 1 (iso and top) is added when a part prints in another orientation or an instance is rotated.
- **Fixtures.** `npm run smoke` builds a hinged box an agent wrote in the syntax experiment, plus two M0 parts that keep the older `part(shape, name)` form so legacy scripts stay covered (`apps/server/scripts/fixtures/`).
- **Locale.** Native exporters reset the process locale to C, which made Python write project files as ASCII under some environments; the worker writes them as UTF-8 explicitly.

## 10. Risks to test early

1. **Can agents write good build123d?** M0 answers this before any app code exists.
2. **Headless rendering:** WebGL speed and reliability in headless Chromium. Hosted containers have no GPU, so they need software rendering (SwiftShader), which recent Chrome versions only allow with explicit flags. _M2: works locally with installed Chrome; a 4-view render takes well under a second once warm. The SwiftShader fallback is untested._
3. **Face picking:** mapping viewport triangles to OpenCASCADE faces; whether linked faces can be found again after a rebuild. _M3: triangle → face id works through `faceRanges`. Re-matching found every face of the test parts again after width, height and wall changes, and reports removed features as missing._
4. **Build latency and transfer size:** warm-worker build times plus sending meshes from Python to Node to the browser. This decides whether sliders feel live.
5. **Install footprint:** a reliable one-command start with Node, a uv-managed Python environment and Playwright's Chromium.
6. **MCP client limits:** image content in tool results and output size limits in Claude Code. _M2: renders are 100–150 KB PNGs (1024 × 768), checked with the MCP SDK client; not yet tried in Claude Code itself._

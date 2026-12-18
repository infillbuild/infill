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
│  Store: SQLite, + blobs (meshes, exports) in a folder   (later: object storage) │
│  Geometry client: a worker per project, each in a sandbox, limits, restarts     │
│  Agent renderer: headless Chromium + shared scene package → PNG                 │
└────────────────────────────────────┬────────────────────────────────────────────┘
                                     │  RPC: JSON lines over stdin/stdout
                                     ▼
┌─────────────── Geometry workers (Python; one job at a time each) ───────────────┐
│  build123d + infill   · runs model.py · keeps the last build in memory          │
│  tessellate · measure / query · printability · requirements ·                   │
│  link descriptors · export 3MF/STEP/STL                                         │
│  No access to the store: files go in, results (and export files) come out.      │
│  Sandboxed: no network, no files outside scratch, memory and time limits.       │
└─────────────────────────────────────────────────────────────────────────────────┘
```

**The two zones:**

- **TypeScript server (trusted).** It owns all state and never runs agent-written code.
- **Python workers (untrusted).** They run the model scripts and do everything that needs real B-rep geometry, but hold no state worth protecting.

Local and hosted servers differ only in how the workers are isolated: every worker starts in a sandbox (macOS's locally, an E2B sandbox on infill.build, or a container) with no network, no files beyond its own scratch folder, and memory and time limits; export files come back over the protocol (see the geometry client below, and [hosting.md](hosting.md), step 3).

**Who draws what:** Python computes geometry (meshes, measurements, checks). TypeScript draws everything, for you and for the agent, with the same code (see _Shared scene package_ below).

## 2. Components

### Browser app (React + TypeScript, TanStack Start)

- **Stack:** TanStack Start (TanStack Router with file-based, typed routes, on Vite), TanStack Query for server data, Zustand for live and per-project UI state, React Hook Form with Zod for forms, the React Compiler. Code is split into `api/` (the only place that calls the server), `features/` (projects, profile, workbench) and `routes/` composing them.
- **Rendering:** the workbench routes (`/projects`, `/p/$projectId`, `/l/$linkId`) are client-only (`ssr: false`): three.js, Monaco and the WebSocket need the browser. Fastify serves the pages through Start's request handler (in development inside Vite's middleware stack, otherwise from the build), so public pages are server-rendered on the same origin: the public site (`/`, `/privacy`, `/terms`, under the `_site` layout, built in `apps/site`) is the first. infill.build shows it (`INFILL_SITE=1`); elsewhere its pages redirect to `/projects`.
- **Two levels:** `/projects` lists every project as a card (a client-rendered iso view of its latest version, its status, who made it: the agent or you); `/p/$projectId` is the full-screen editor. Without the public site, `/` opens the projects page.
- **URL state:** the version viewed (`?v=`) and the inspector tab (`?tab=inspect|history`) are in the URL.
- **Viewport:** a React wrapper around the shared scene package (below) that adds orbit controls, picking and the copy-link action.
- **Editor layout:** docked side panels with the stage between them, so what the camera frames is what is visible; only the tools float over it.
    - No top bar: the stage runs the full height between the panels
    - Left: on top the way back to the projects and the project; below, the model tree (parts and joints, or plates in Print mode)
    - Stage: the Model | Print switch (assembled or plates), the tool bar (select, measure, section, overhangs, code, hide panels) and the view gizmo
    - Right, Inspect: what is selected (part details, picked entities with copy link), or with nothing selected the parameters, the print check and the project's printer
    - Right, History: what the agent is doing now (live tool calls) and every version; the tab shows the version on screen
    - Right, top and bottom: Share (copies a link to the project) on top; Export ("Open in Bambu Studio", 3MF, STL, STEP) at the bottom
- **Live updates:** events come over a WebSocket and invalidate the matching queries (data is otherwise never refetched); after a reconnect everything is refetched. The socket subscribes as its user and hears only about that user's projects and settings. When the agent builds, the viewport updates on its own. The browser never switches project for the agent: what's on screen is the user's, and the agent gives the user the viewer link.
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
    - serving the web app: pages through TanStack Start's request handler, the client build via `@fastify/static` (`web.ts`)
- **Server layout:** `app.ts` only puts the server together. The cross-cutting parts are named plugins in `plugins/`, wrapped in `fastify-plugin` so they apply to the whole server: `services` (the workspace, Better Auth, the local user and the renderer as instance decorators, so every plugin uses `app.workspace` and so on), `allowed-hosts` (the Host/Origin guard: hosts from `INFILL_PUBLIC_URL`, localhost and `INFILL_ALLOWED_HOSTS`; origins same-origin or the public URL's), `errors` (every error as problem details, see below) and `authentication` (`app.authenticate`, an `onRequest` hook that sets `req.user` before the body is read). Every area of the API is a plugin in `routes/` (`mcp`, `auth`, `user`, `projects`, `exports`, `links`, `live`). The project routes are registered under `/api/projects/:id`, where a second `onRequest` hook resolves `req.project`, so no handler sees a project its caller may not.
- **Logging:** Fastify's logger (pino) everywhere, also handed to the geometry worker and the renderer: readable lines in a terminal (`pino-pretty`), JSON otherwise, at `INFILL_LOG` (default `info`). Requests aren't logged one by one. Only the startup banner is plain text.
- **MCP endpoint:** the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`). `createMcpHandler` builds a fresh server per request and speaks the 2026-07-28 protocol; 2025-era clients (an `initialize` handshake, as most clients still send) are answered the same way, per request and without a session, so GET and DELETE get a 405. It is mounted as a Fastify route through `toNodeHandler` from `@modelcontextprotocol/node`, which takes Node's raw request/response and the body Fastify already parsed. Each request's server acts for one user: the local user while sign-in is off; with sign-in required, the user of the request's OAuth access token, which `requireMcpAuth` checks (a JWT: signature against Better Auth's keys, issuer, audience = `/mcp`, expiry). Without a valid token `/mcp` answers 401 with where to sign in, and the request goes no further.
- **Users and sign-in:** Better Auth (`auth.ts`). Its `user` table, in the store's database, is the user model; projects store its user ids. It always runs: a built-in local user (`local@infill.invalid`, no password) owns everything and nobody signs in, until `INFILL_SIGN_IN=1` requires sign-in. Then people sign in on the web app's `/sign-in` page (email and password, or GitHub and Google where configured), the browser API and WebSocket take the Better Auth session from the cookie (401 without one, which sends the workbench to `/sign-in`), and `routes/auth.ts` forwards `/api/auth/*` and the OAuth discovery documents to Better Auth. MCP clients sign in through OAuth 2.1 with Better Auth as the authorization server: `mcp()` (sign-in and consent pages are the web app's `/sign-in` and `/consent`), `cimd()` for client ID metadata documents, `jwt()` for access tokens. Every route that acts for someone resolves the caller first (`app.authenticate`, in `plugins/authentication.ts`), and `Workspace.resolveProject(user, ref)` is the access check.
- **Schemas:** Zod, which the MCP SDK already uses for tool inputs. Routes declare their params, query, body and replies as zod schemas through `fastify-type-provider-zod`: requests are validated before the handler runs and typed inside it; replies are typed, checked and stripped of fields their schema doesn't name. The reply schemas live in `packages/schemas`, so the web app reads the same types.
- **API conventions:** status codes say what happened: 201 with a `Location` for a new link or export, 204 with no body for a delete, 404 for anything that doesn't exist or isn't the caller's (a `NotFoundError`, also for unknown `/api` routes). Replies carry the thing itself, without `ok` wrappers; the `ok` in build replies says whether the build succeeded, since a change that builds badly is still saved. Errors are RFC 9457 problem details (`application/problem+json`): `title` the status phrase, `detail` the message to show, `code` a stable name for programs (`bad_request` and `invalid_request` 400, `sign_in_required` 401, `forbidden` 403, `not_found` 404, `conflict` 409 with the file as it is now, `internal` 500). `GET /api/openapi.json` describes the browser API as OpenAPI 3.1, generated from the route schemas by `@fastify/swagger` (`openapi.ts`); MCP, the WebSocket, Better Auth and the pages are left out.
- **Workspace service:** projects, files, parameters, requirements, references, links and versions. All writes go through it, and each write emits an event to the browser.
    - Migration `0005_working_state` adds the working revision, build status, change index and tool payload expiry. Each project has separate queues for file access and builds. A build captures files, overrides and printer settings together, then releases the file queue while CAD runs. Agents can read and edit the next revision during a build. A file batch and its revision commit together. A successful new version clears the running status in its own transaction. Startup marks interrupted attempts failed.
    - MCP edits require the revision from `view` or the preceding edit. Browser file saves compare the original text per path, and restores pass a working revision. `changes_since` is an independent replay cursor alongside the shared `since_last` notices.
    - Project detail includes only the latest version in `versions`. Fetch history with `GET /api/projects/:id/versions?before=N` (50 entries per page) and saved checks and profile with `GET /api/projects/:id/versions/:seq`. `GET /api/projects/:id/compare?from=N&to=M` returns the changes between two saved versions. The browser waits for the selected mesh and pins exports to its sequence.
- **Edit tools:** str_replace, insert, etc. are implemented here. They're plain text operations and never need Python.
- **Geometry client** (`geometry.ts`, `sandbox.ts`):
    - a Python worker per project, running one job at a time, so a script can't see another user's work. Workers start when first needed, and stop when idle (locally) or pause (hosted);
    - each worker starts in a sandbox (`INFILL_SANDBOX`): `macos` (the default on a Mac: Seatbelt through `sandbox-exec`; no network, no other programs, writes only in the worker's scratch folder, no file contents from the home and temporary folders beyond Python's own), `docker` (a container per worker from `worker/Dockerfile`: no network, read-only file system with a tmpfs as scratch, memory, CPU and process limits, optionally gVisor with `INFILL_WORKER_RUNTIME=runsc`) or `off`. The worker gets a minimal environment, none of the server's variables.
    - inside the worker, an audit hook (`guard.py`) turns what the sandbox blocks into errors the agent can act on ("Model scripts can't use the network"), while model and query code run. It is not the boundary: scripts can switch it off; the sandbox still holds then (`npm run isolation` checks both).
    - limits per job: time (`INFILL_BUILD_TIMEOUT_MS`, 120 s) and memory (`INFILL_WORKER_MEMORY_MB`, 2048; watched here and checked against the worker's peak after each job, or the container's own limit). Over a limit, the worker is stopped and the job fails with a message saying which; it restarts on the next job and rebuilds from the stored files.
    - exports come back over the protocol and are written here: the worker shares no folder with the server
- **Store:** SQLite through Kysely (`db.ts`): one Kysely instance over Node's built-in `node:sqlite` (Better Auth's `NodeSqliteDialect`), shared with Better Auth, so both use one connection. Our tables are typed (`Database` in `db.ts`) and every query goes through the query builder; the `Store` is async, so another dialect (Postgres) can go underneath. File snapshots are JSON in the database; there are no stored thumbnails (the project cards render theirs in the browser).
    - **Blobs** (`blobs.ts`): what the database points at but doesn't hold, behind one interface (`BlobStore`: put, get, stat, list, delete, delete a prefix), so where they live is a setting. `FsBlobStore` keeps them in the `blobs` folder, a key's names as its path, written to a temporary file and renamed into place, and refuses new ones below 2 GB of free disk (they come from the worker; the database on the same disk needs room). Object storage is another implementation of the same interface, for when there's more than one app server. Keys are names of letters, digits, `.`, `-`, `_` and `+` joined by `/`, never starting with a dot, so none leaves the folder.
    - A version's **mesh** is a blob (`meshes/<project>/<seq>.json`), sent to the browser as stored: meshes are almost all of a project's data (hundreds of KB a version, where the rest of a version is a few KB). The mesh is written before its version's row, so a failed version leaves a mesh that the next one replaces, and a mesh is served only when its version exists. Deleting a project deletes its rows, then its meshes. Migration `0004_mesh_blobs` moved them out of the database.
    - **Exports** are blobs too (`exports/<project>/<token>/<name>`, `exports.ts`): each has a link that needs no session (the token is the key, since Bambu Studio and agents download it) and lasts a day, by the blob's age; deleting the project removes them.
    - Every project has an owner (`projects.owner_id`, a Better Auth user id); each project has its printer and material (`projects.printer`, `projects.material`); per-user data has its own tables: `user_settings` (the default printer and material for new projects) and `agent_cursors` (the `since_last` cursor per user and project). The edit lock is columns on `projects`.
    - `tool_calls` records every MCP tool call: its arguments, its result (text as it was, up to 32 Ki characters each for arguments and combined result text; images only by their size), whether it worked and how long it took. A call goes with its project; one on no project goes with its user. New calls expire their arguments and results after 30 days on the next hourly sweep triggered by a call. Metadata remains. Existing records have no expiry.
    - `usage_days` adds up what each user's projects used, per day (UTC) and kind: every worker job by its method (`build`, `preview` for a build without checks, `export`, `query`, …) with the time the worker took, and `sandbox` for the time a hosted sandbox ran, which is what E2B bills. The geometry worker reports both as they end (`onUsage`), and they count towards the project's owner. Each version records the bytes it stores (`versions.bytes`: its mesh and its JSON). `npm run usage` prints the totals per user.
    - **Limits per user** (`config.limits`, each a setting, `0` for none; a server only its own machine reaches has none by default): how many projects a user has, how many builds that save a version they start in 10 minutes (counted in memory, `limits.ts`), what their versions store, and how many of their projects have a hosted sandbox running at once (`RunningSandboxes` in `e2b.ts`). The first three are checked in the workspace before anything changes, so a refused build saves nothing and counts for nothing; they apply to the project's owner, like usage. A refusal is a `LimitError`: its message says which limit and what gets the user going again, the browser API answers 429 with code `limited`, and an agent gets the message as the tool's error. The limits are there against abuse, not to hold anyone's work back, so there are two ways past them. `limit_exemptions` lists the accounts they don't apply to (`npm run limits -- lift <email>`, `restore` to undo; the server asks the table each time, and a provider hears no owner for such an account's projects, so its sandboxes count one by one). And the account page shows the limits with what the account keeps (`GET /api/limits`) and takes a request for higher ones (`POST /api/limits/request`, three a day per account), which is an email to `INFILL_LIMIT_REQUESTS_TO` with a Reply-To of the person asking; every refusal says where to ask. Nothing about a request is stored.
    - Schema migrations: Kysely's migrator records them by name (`kysely_migration`); they're append-only, and the ones with several steps run in a transaction of their own (Kysely doesn't wrap DDL on SQLite). `0001_initial` creates the schema; `0002_project_printer` gives each project its printer and material (from its owner's pick) and drops the old printer switches outside projects from `changes`; `0003_tool_calls` adds the record of tool calls. `0006_usage` adds the usage table and counts the size of the versions already there. Better Auth migrates its own tables first, because ours reference its `user` table.
    - Local location: `~/Library/Application Support/Infill/` on macOS, `$XDG_DATA_HOME/infill` elsewhere (`INFILL_HOME` overrides)
    - Hosted: the same SQLite file and blobs folder on a disk that outlives deployments, backed up every night on the server and off it (`deploy/backup.sh`). Object storage for the blobs and Postgres come once one app server isn't enough ([hosting.md](hosting.md), §4).
    - **Kept portable, so that move is a dialect switch** (tried on branch `postgres`, PR #17). Schema and migrations stay database-agnostic:
        - every query through Kysely's query builder; raw SQL only where both databases read it the same (the `CHECK` constraints). Per-database connection setup (`PRAGMA`) stays in `openDatabase`.
        - column types `text` and `integer` only: timestamps as ISO 8601 text, JSON as text, no SQL booleans, dates or blobs
        - nothing SQLite-only: no `rowid`, no `INSERT OR REPLACE` (use `onConflict`), no `json_*` or date functions in queries (do that in TypeScript), no reliance on SQLite's loose typing
        - aggregates other than `max` over integer columns come back as strings on Postgres (`count` is a bigint): convert in TypeScript
        - migrations through Kysely's schema builder, append-only; where SQLite can't `ALTER` something, rebuild the table so the result is the same on both
        - ids are UUIDv7 strings made in TypeScript (`ids.ts`, also for Better Auth's rows), stored as `text`: the database numbers nothing, and ids still sort by time (`since_last`'s cursor relies on that)
- **Agent renderer:** a headless Chromium (via Playwright), kept warm, that loads a minimal render page built from the shared scene package. It receives the cached meshes and view options, renders, and returns a PNG. It only ever loads this app's own page. The page asks for meshes by their API URL; the renderer answers those requests itself from the store (`page.route`), since it isn't anyone signed in.
    - **Why a browser:** there's no mature browser-free option today. headless-gl only supports WebGL 1, which three.js dropped in r163. Running three.js's WebGPU renderer on Node's WebGPU bindings (Dawn) is experimental.
    - **Kept lightweight:** uses Playwright's headless shell build, or an installed Chrome.
    - **Swappable:** sits behind a small interface (`render(options) → PNG`), so a browser-free renderer can replace it later without touching the scene package.
- **Slicer handoff:** the same everywhere, local or hosted: the browser opens Bambu Studio's link to an export (`bambustudioopen://<url>` on macOS, `bambustudio://open?file=<url>` on Windows and Linux), and Bambu Studio downloads the file, asking first whether to trust the site. `open_in_slicer` answers the agent with the same links, for the user to click. The server never opens apps itself, so there is no second path for when it runs on the user's machine.

### Geometry worker (Python)

A long-lived Python process per project, sandboxed and running one job at a time. The worker caches the latest shapes. Ordinary queries run on isolated copies. Queries that can access model globals or helpers detach the build from the cache to prevent mutations through aliases. The query timeout allows a full build plus 60 seconds. Version digests record the scheme and CAD library versions, with separate hashes for solids and placements, and for print layout. A change to solids or placements under the same scheme and libraries blocks the operation. For legacy versions, library upgrades or layout changes, the server compares the regenerated mesh and instances with the saved version. On success it persists the new digest and retains any differing original plate layout for export. Every method gets the files, the param overrides and the printer profile. RPC methods:

| Method                                       | Does                                                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build(files, overrides, profile, preview?)` | Runs `model.py`. Returns parts, instances, joints, plates, tessellated meshes with per-face/edge IDs, declared params, printability checks, errors with line numbers |
| `query(code)`                                | Runs Python against the last build's parts and returns text                                                                                                          |
| `describe(entities)` / `match(descriptors)`  | Turns picked faces and edges into stable descriptions for links, and finds them again after a rebuild                                                                |
| `set_param_default(name, value)`             | Rewrites the `param()` default in `model.py` with Python's own parser, so it's safe; returns the new file text                                                       |
| `export(format, parts?, plate?)`             | Writes a 3MF / STEP / STL file in the worker's scratch folder and sends it back (base64); the server stores it                                                       |

#### Checks

Project files define checks. Visual edits write simple literal helper calls in Python, guarded by the project revision, and build a version. The worker discovers `checks.py` and scripts under `checks/`. It records source locations and collects helper definitions. Decorated Python functions receive independent copies of the design in a separate sandbox job verified against the built geometry. The checks job uses the time remaining from the build budget. Check failures and errors leave geometry available for inspection. If discovery stops early, previously present checks that could not be found stay unverified until a complete run can establish their removal. Errors inside individual callbacks do not interrupt discovery.

Built-ins consume the completed part, instance, joint and plate summaries. The browser previews the same pure evaluator as the server in `@infill/schemas/checks`. Wall and support estimates are heuristic. A missing part, incomplete measurement or unverified joint yields an inconclusive result.

The version report stores definitions, outcomes and changes relative to the preceding build. The source files are the only definitions. Visual edits use the same working file revision as other changes. A live report adds any unbuilt file paths so an agent knows when the saved result is out of date. Custom check fingerprints include helper modules and the syntax trees of check scripts, excluding standalone literal built-in declarations. Consecutive failures retain the last passing version. MCP clients receive a short example at initialization and can request the checks topic for the helper API and worked examples.

- **Locally,** a worker is the uv-managed Python started in macOS's sandbox (`INFILL_SANDBOX=macos`, the default on a Mac): no network, no other programs, writes only in its scratch folder, and memory and time limits per job. It runs model scripts and `query` code with `exec`.
- **Hosted,** a worker runs in an E2B sandbox (`INFILL_SANDBOX=e2b`): a VM per project with the internet blocked, started from a template that holds it running, paused when idle. See [hosting.md](hosting.md), step 3.

### Helper library `infill` (imported by model scripts, lives in the worker)

- **`infill.param()`, `infill.Part`, `infill.ReferencePart`, `part.at()`, `infill.Joint`, `infill.Assembly`:** parameters, printed parts with their print orientation, reference parts (what the design fits around, not printed), instances, joints. `model()` returns the assembly. This is the metadata layer, written as plain code.
- **`clearance("sliding" | "snug" | "press")` and `profile()`:** read the project's printer and material profile, which the server passes in with each build.
- **Print-friendly helpers:**
    - chamfered base edge (against elephant's foot)
    - counterbored and countersunk holes
    - nut traps
    - teardrop holes
    - text emboss and engrave
- **Re-exports:** bd_warehouse threads and fasteners.

The print-friendly helpers and the bd_warehouse re-exports aren't built yet. What exists besides the metadata layer: `clearance()`, `profile()`, `interference(a, b)` and `distance(a, b)`.

### Repository layout (monorepo)

```
apps/server       Fastify server: MCP, API, WebSocket, store, geometry workers, agent renderer
apps/web          TanStack Start app (React, TanStack Router + Query, Tailwind, shadcn/ui)
apps/site         the public site: landing page, docs (Markdown in src/docs/content) and legal pages, mounted by apps/web's _site routes
packages/scene    shared three.js scene, used by apps/web and the agent renderer
packages/schemas  Zod schemas: tool inputs, build results, events
packages/ui       the shared theme and components of apps/web and apps/site
worker/           Python geometry worker + infill helper library
deploy/           the production image, compose file, deploy and backup scripts
```

### Running it

infill.build runs one container image, built by CI from `main` and deployed by hand ([deploy/](../deploy/README.md)). For development, `npm install` and `npm run dev` from a checkout; the README lists what has to be installed first, and [uv](https://docs.astral.sh/uv/) sets up the workers' pinned Python environment on first run.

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
    - author, the printer profile it was built with, the build result (parts, params, checks, plates) and the mesh
    - later: parent (for variants) and a thumbnail
- **Failed builds** appear in the activity feed, not the timeline.

## 4. MCP tool API (MVP)

| Group                        | Tools                                                                                                                       | Notes                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project                      | `list_projects`, `create_project(name)`, `get_project(project)`                                                             | Creating builds nothing and returns at once; the agent writes the model with `create`. Every other tool takes `project`: the server keeps no state per connection. |
| Edit (text editor semantics) | `view(path, range?)`, `str_replace(path, old, new)`, `insert(path, line, text)`, `create(path, content)`, `undo_edit(path)` | Mirrors Anthropic's text editor tool. Edits only change text; nothing runs until `build`.                                                                          |
| Build and inspect            | `build(summary)`, `render(views?, highlight?, section?, labels?, link?)`, `query(code)`                                     | Renders come from the shared scene package, so they look like your viewport. `render(link=…)` shows the view a link was made from.                                 |
| Context                      | `resolve_link(url)`, `list_references()`, `view_reference(name)`                                                            | `resolve_link` turns a link you pasted into its project, version, entity descriptions and a highlighted render. There is no implicit "current selection" (see §6). |
| Checks                       | `create('checks.py', content)`, `list_checks(project, version?)`                                                            |                                                                                                                                                                    |
| Versions                     | `list_versions()`, `revert(version)`, `compare_versions(project, from_version?, to_version?, render?, views?)`              | `compare_versions` reports part, placement, parameter, printing and check changes between two saved versions, with a review URL and optional paired renders.       |
| Output                       | `export(format, parts?)`, `open_in_slicer(parts?)`                                                                          |                                                                                                                                                                    |
| Knowledge                    | `get_printer_profile(project)`, `docs(topic)`                                                                               | build123d cheat sheet, `infill` helpers, printing design rules.                                                                                                    |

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
requirements:  [✓ width 42.0 mm, ✗ total height 31.2 > 30]
since_last:    [user set wall 2.4 → 2.8, user edited model.py lines 12–18]
image:         4-view composite PNG (iso, front, top, right)
```

### Pushing context through tool results

An MCP server can't put anything into the agent's context unasked: its notifications (in 2026-07-28 on a `subscriptions/listen` stream the client opens) tell the client that a list or a resource changed, not the model what the user did. Instead, every tool result carries a `since_last` block listing changes the human made to the project since the agent's previous call: parameter changes, code edits, reverts. The agent is editing those same files, so it has to know about them. Selections are deliberately left out (see §6).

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

- **When the agent is idle** you can save drafts in Monaco and build a version separately.
- **While the agent is mid-change:** a strip says so; untouched files follow its edits live, and your next edit takes over.
- **Conflicts:** `str_replace` fails if the text changed underneath.

## 6. Links: how you point the agent at geometry

Clicking in the UI only selects things on screen. It never changes what an external agent sees. To point the agent at something, you hand it a **link** explicitly, the way Figma's remote MCP server works from copied layer links, not from the current selection.

**Rule:** neither follows the other implicitly. The agent names the project on every call, and the UI never switches project for the agent.

### Making and using a link

1. Select faces, edges, a region, a measurement or an annotation, then **Copy link** (⌘L or right-click).
2. The server stores an immutable link record and puts readable text plus a URL on the clipboard:
   `Body · top face (planar, +Z, 60×40 mm) http://localhost:7777/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f`
3. You paste it into Claude Code with your instruction ("make this 2 mm thicker").
4. The agent calls `resolve_link(url)` and gets the project, the version the link was made on, the entity descriptions, and a render with the entities highlighted.
5. Opening the URL in a browser shows the same thing highlighted. That's useful for sharing in the hosted version.

### Link record

```
id: 019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f · project: Bracket · version: v17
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

## 7. Local and infill.build

infill.build and a server on your machine run the same code; only the configuration differs. [hosting.md](hosting.md) has how it got there and what's left.

| Concern          | Local (development, self-hosting)                                                                                   | infill.build                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| App server       | one built-in user unless sign-in is required; answers only to its public URL and localhost                          | one instance, sign-in required (Google), every project owned and access-checked                                                |
| Storage          | SQLite through Kysely with file snapshots in it; meshes and exports as files (blobs), exports behind day-long links | the same, on a volume that outlives deployments, with nightly backups on and off the server; object storage and Postgres later |
| Geometry workers | a Python worker per project, in macOS's sandbox: no network, files only in scratch, memory and time limits          | a Python worker per project, in an E2B sandbox with the internet blocked                                                       |
| Agent renderer   | the installed Google Chrome, headless                                                                               | Chromium in the app's container, software rendering                                                                            |
| Agent            | external via MCP, as the built-in user (or signed in over OAuth with sign-in required)                              | external via remote MCP, signed in over OAuth; a built-in agent later                                                          |
| Slicer handoff   | Bambu Studio's link to the export, presets from the installed Bambu Studio                                          | the same link, presets from the image (a pinned Bambu Studio release)                                                          |
| Links            | `INFILL_PUBLIC_URL/l/<id>`, only for the project's owner                                                            | `https://infill.build/l/<id>`, only for the project's owner; sharing later                                                     |

## 8. MVP feature cut

### MVP

Ticked as of 2026-11-07.

- **Run it:**
    - [x] Hosted at infill.build: sign-in, remote MCP over OAuth, sandboxed workers ([hosting.md](hosting.md)). The planned one-command local start (`npx <app>`) was dropped for it
- **Projects and versions:**
    - [x] Projects, workspace store, linear version timeline with revert
- **Agent loop:**
    - [x] MCP tools from §4, including `since_last` and server instructions. Missing: `list_references`, `view_reference` (M4)
    - [x] Python workers: a sandboxed worker per project, timeouts, restart, kernel error explanations
    - [x] Shared scene package; agent renders via headless Chromium: multi-view, highlight, face labels, section
    - [x] `docs` tool with build123d cheat sheet and printing design rules
- **Helper library and printing:**
    - [ ] `infill` helpers: `param`, `part`, `clearance`, `profile` + 4–5 print helpers + bd_warehouse. The first four exist; the print helpers and bd_warehouse don't
    - [x] Printability checks: build-plate fit, overhang map, thin-wall warnings
    - [ ] Requirements checklist with automated checks
    - [x] Printer profile: one Bambu printer, PLA + PETG clearances (five printers and four materials)
- **Browser:**
    - [x] Viewport: orbit, pick face/edge/vertex, copy link (⌘L), section plane, measure, overhang overlay
    - [x] Panels: parameters (live preview), code (Monaco, take-over lock), requirements, printability, timeline, activity feed.
- **Imports and output:**
    - [ ] Imports: STEP, STL/3MF as reference geometry, photos as references
    - [x] Export 3MF/STEP/STL, open in Bambu Studio

### Next (v1.1)

- [ ] Draw or annotate on the view; region select
- [ ] Variants (branches) and visual diff
- [ ] Test-coupon helper and skill
- [ ] Feature list with geometry highlighting; dimension callouts

### Later

- [ ] Built-in agent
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

| #   | Goal                                                   | Contents                                                                                           | Output                                                      | Status                          |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------- |
| M0  | Spike: can agents write good build123d? (2–3 evenings) | Claude Code + plain build123d + a small render script, on the three test parts                     | Go/no-go, plus a list of what the tools and docs must cover | Done: go                        |
| M1  | Walking skeleton                                       | TS server, store, edit tools, `build` via one Python worker, live viewport, 3MF export             | First part printed through the app                          | Done (printing not yet tried)   |
| M2  | Agent feedback quality                                 | Renders, `query`, error explanations, printability, `docs`, `infill` helpers, printer profile      | The agent fixes its own mistakes                            | Done, see notes below           |
| M3  | Human side                                             | Picking + copy links, parameters, code editor + lock, timeline, activity feed, measure and section | You can steer by pointing and tweaking                      | Done, see notes below           |
| M4  | Complete the MVP                                       | Imports, requirements, slicer handoff, visual polish                                               | MVP done                                                    |
| H   | Hosted launch                                          | Owners, async store, sandboxed workers, sign-in and remote MCP over OAuth, deployment              | infill.build                                                | Done ([hosting.md](hosting.md)) |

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
    - Printer (A1 mini, A1, P1S, X1C, H2D) and material (PLA, PETG, ABS/ASA, TPU) are picked in the browser, per project (the editor's inspector). The projects page holds the user's default, which new projects start with; changing it leaves existing projects alone.
    - Every build sends the profile to the worker, and each version records the profile it was built with.
    - Changing the profile makes the next build produce a new version even if the files are unchanged.
- **`query`** runs REPL-style: it returns printed output plus the value of a trailing expression. Shapes and lists of shapes are summarized with their bounding boxes.
- **`docs`** had five topics (eight since assemblies). `npm run check-docs` executes every code example through the worker.

### M3 implementation notes

How M3 was built, and where it differs from the plan above:

- **Picking** (scene package, `PartScene.pick`).
    - Vertices within 8 px of the pointer win over edges within 6 px, which win over the face under the pointer. Vertex positions are a mesh field (`vertexPositions`).
    - Edges and vertices are matched in screen space, then checked for occlusion with a raycast, so hidden ones are never picked. Raycasting is brute force (no BVH); fine for the test parts, worth revisiting for very large meshes.
    - With a section active, cut-away geometry can't be picked, and clicking the cap gives a point on the section plane (no entity).
    - Click selects, shift- or ⌘-click adds, right-click opens a menu (copy link, clear, measure), Esc clears. Selected edges are drawn as thin tubes and vertices as dots, sized in screen pixels; highlights for the agent use the same yellow.
- **Links.**
    - The worker describes each picked entity (`entities.py`): type, label ("hole Ø4 mm (axis Z, 10 mm deep)", "top face (planar, +Z, 59 × 38.87 mm)"), center, a point on the entity, bounding box, area/length, normal or axis, radius, concave or convex, adjacent faces, and a selector that runs in `query`. The selector is the simplest form that is verified to select exactly that entity (`.sort_by(Axis.Z)[-1]`, `.filter_by(GeomType.CYLINDER).sort_by(Axis.X)[0]`), else nearest-center.
    - The server stores the descriptors plus the camera of the view the link was made in. The clipboard gets `Body · top face (planar, +Z, 60 × 40 mm) http://localhost:7777/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f`. When the browser refuses the clipboard (embedded browsers do), the link is shown in a field to copy by hand.
    - Matching after a rebuild scores candidates of the same type by position (in absolute terms or relative to the part's bounding box, whichever is closer, so a parametric resize still matches), size, radius and orientation. Results are `same`, `changed` (with what changed, e.g. "moved +2 mm in Z") or `missing`, and flag near-ties as ambiguous.
    - `resolve_link` returns the link's project id, which the agent passes to the other tools. Its render shows the latest version from the link's camera ("user's view") plus front, top (or bottom, for downward faces) and right; highlighted edges and vertices also show faintly through the model. `render(link=…)` gives the same image.
    - `/l/<id>` serves the app to browsers (the link's version, entities selected, from the link's camera) and the record to JSON clients.
- **Sliders.** Numeric params with min and max get a slider, others a field, choices a dropdown, booleans a checkbox. While dragging, preview builds run with overrides (one in flight, the latest value wins; they skip the overhang and thin-wall checks). On release, the worker rewrites the literal default with Python's `ast` (`params.py`, keeps int/float and quote style, refuses expressions and duplicate declarations) and the server builds a user version, e.g. "Set height 18.0 → 27.0 mm". The view doesn't re-frame during a preview.
- **Code workspace.** Code beside Share opens a resizable panel below the viewport and loads Monaco on demand. Save (⌘S) submits a single file patch with the revision and base text. Conflicts return 409. Build (⌘Enter) saves first and verifies the revision. The workspace retains unsaved edits while closed and warns before the page closes.
- **Agent mid-change.** The agent is mid-change while the working files differ from the latest version and the last edit was the agent's (`agentEdits` on the project). Nothing is locked: the browser shows a strip, and the user's next slider, save, build or restore takes over. That records the switch in the agent's change feed and clears its undo history; its unbuilt edits stay in the files, so a slider builds them too. A conflicting buffer is still caught by the revision checks. A printer change doesn't rebuild while the agent is mid-change.
- **since_last.** Human changes are stored as text in a `changes` table: param changes (with file and line), code edits (line ranges plus a short diff), reverts, take-overs and printer profile changes. The store keeps one cursor per user and project (`agent_cursors`; before step 1 of the hosting path, one per project), so it needs no MCP session; every tool result about a project, including errors, starts with the changes there since the agent's previous call on it. The first call on a project starts from that moment. Two agents acting for the same user on one project share the cursor, so only the first to call hears about a change. Failed human builds are reported as such ("the build FAILED (NameError …), so no version was saved and the files contain the broken edit").
- **Measure and section.** Measure (M) snaps to vertices and the centers of circular edges (hole spacing), else to the surface or the section plane; it shows the distance in the scene and ΔX/ΔY/ΔZ in a panel. The section control picks the axis, moves the plane within the model's bounds and can flip which side is kept.
- **Timeline.** Older versions can be restored from the History tab or the "Viewing vN" bar; a restore is a user version and shows up in `since_last`.
- **Testing.** `INFILL_WEB_DIST` points the server at another build of the web app, so a test server can run a new UI while another server keeps serving the old one. `npm run smoke` drives links, previews, slider releases, code saves (including a stale one), the lock and a revert through the browser API, and checks what the agent sees. `npm run ui-smoke` drives the web app itself in headless Chrome.

### Parts, assemblies and plates: implementation notes

How [the design](design-parts-assemblies-plates.md) was built, and where it differs:

- **Worker modules.**
    - `design.py` normalizes a script into parts, instances and joints: `model()` returns an `infill.Assembly` (or one `infill.Part`); a script without `model()` is an error. API misuse (an ambiguous joint end, duplicate names, a list returned) is reported like a model error, at the script line that created the object.
    - `printability.py` rotates each part so `print_down` faces the plate, centers it and drops it to z = 0. Overhangs are judged on the tessellation moved into that frame; walls are measured as modeled. Locations are reported in model coordinates with a description ("roof of a horizontal hole ⌀8 at x −20..20, z 14.9..16").
    - `assembly.py`: overlaps (problems), touching without a joint under 0.05 mm (warnings), and joints. Round fits pair a convex and a concave cylinder on the same axis that overlap along it; concave is decided from the face's outward normal, since face orientation alone is wrong for left-handed parametrizations (teardrop holes). Flat fits judge the smallest gap between facing planar faces, with resting contact reported separately. The hinge sweep moves `a` plus everything pressed, glued or screwed to it.
    - `plates.py`: shelf packing per material, 5 mm apart, long side along X, each plate's block centered on the plate.
    - Older scripts keep their old leniency: several solids in a part and overlaps are warnings, and contact without a joint isn't reported.
- **Thin walls.** Samples are spread evenly by area (large triangles are subdivided), then two finer passes search around the thinnest readings. The round-2 bridge deck now reads 10.30 mm (true 10.28; the old sampling said 12.85), and builds got slightly faster.
- **Mesh payload.** Part meshes stay in the part's modeled frame; `instances` and `plates` carry row-major 4 × 4 matrices. The scene bakes each placement into its own arrays, so picking, overlays, labels and section caps work unchanged in both layouts. Picks carry the instance name (`EntityRef.instance`); links and the selection panel name the instance ("Tile #2 · top face"). Entity coordinates stay the part's own.
- **Views.** The assembled view has an endless floor grid at z = 0 (a shader that fades with distance, fainter from below) and quiet overall width, depth and height guides on the sides facing the camera; agent renders leave the guides out. The plate view shows the plate with its size along two edges and frames the whole plate; `render(zoom=2)` gets closer.
- **Printer changes.** Each project has its printer and material, in the editor's inspector; changing them goes through a dialog, then rebuilds the project as a user version ("Rebuilt for Bambu Lab A1 mini · PLA"), so plates and clearances match the selection. The change is reported in that project's `since_last`; the rebuild is skipped while the agent has unbuilt edits (its next build uses the new printer). The projects page holds the default for new projects, which isn't news to agents.
- **Export.** 3MF and STL hold one plate (default plate 1); STEP holds the assembly as placed, or one plate. The browser exports the plate on screen. For a Bambu printer the 3MF is a Bambu Studio project: `worker/src/infill_worker/bambu.py` takes the printer, process and filament presets from the installed Bambu Studio's system profiles (or `INFILL_BAMBU_PROFILES`; the worker image carries a pinned release's, from Bambu Studio's repository) and writes them flattened into `Metadata/project_settings.config`, so the project opens on those presets, unmodified. Without the profiles, or for a material Bambu has no preset for, it writes a plain 3MF.
- **`query`** gets the model's own module globals (helper functions, constants, `infill`), plus `instances`, `printed` and `assembly`.
- **Part kinds.** Every part has a kind: `printed` (`infill.Part`) or `reference` (`infill.ReferencePart`, a thin subclass). The assembly checks, the meshes, picking, links and `query` treat all parts alike. What is about printing asks for the kind: `check_printing`, the plates and every export take printed parts only. The build result has one `parts` list, in the model's order; only a printed part's summary has print facts, so code that reads them narrows by kind first (`printedParts`, `isPrintedPart` in `@infill/schemas`). A mesh says its kind only when the part isn't printed, so the meshes of printed parts stay as saved versions have them; the scene draws a reference part see-through and frames it, while the dimension guides and the size in a render's caption measure the printed parts. The geometry digest includes kinds only when some part isn't printed, which keeps the digests of versions saved before, and versions saved before kinds read as all printed. Another kind of part that isn't printed (bought hardware: screws, magnets, bearings) would be one more kind with its own rules.
- **Build render.** The assembly by default; plate 1 (iso and top) is added when a part prints in another orientation or an instance is rotated.
- **Fixtures.** `npm run smoke` builds a hinged box an agent wrote in the syntax experiment, plus the two M0 parts, a pipe bracket and a box with its lid (`apps/server/scripts/fixtures/`).
- **Locale.** Native exporters reset the process locale to C, which made Python write project files as ASCII under some environments; the worker writes them as UTF-8 explicitly.

## 10. Risks to test early

1. **Can agents write good build123d?** M0 answers this before any app code exists.
2. **Headless rendering:** WebGL speed and reliability in headless Chromium. Hosted containers have no GPU, so they need software rendering (SwiftShader), which recent Chrome versions only allow with explicit flags. _M2: works locally with installed Chrome; a 4-view render takes well under a second once warm. The SwiftShader fallback is untested._
3. **Face picking:** mapping viewport triangles to OpenCASCADE faces; whether linked faces can be found again after a rebuild. _M3: triangle → face id works through `faceRanges`. Re-matching found every face of the test parts again after width, height and wall changes, and reports removed features as missing._
4. **Build latency and transfer size:** warm-worker build times plus sending meshes from Python to Node to the browser. This decides whether sliders feel live.
5. **Install footprint:** a reliable one-command start with Node, a uv-managed Python environment and Playwright's Chromium.
6. **MCP client limits:** image content in tool results and output size limits in Claude Code. _M2: renders are 100–150 KB PNGs (1024 × 768), checked with the MCP SDK client; not yet tried in Claude Code itself._
7. **Sandboxing model scripts (hosted):** every build and `query` runs code an agent wrote. Isolating it per user with no network and with CPU and memory limits, while keeping slider previews fast, decides where Infill can be hosted and what a build costs. Step 3 in [hosting.md](hosting.md).

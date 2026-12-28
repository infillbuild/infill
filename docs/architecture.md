# Architecture

How Infill is built: the components, the project model, the MCP tools, links, and how a server on your machine differs from infill.build. The helper library that model scripts import is `infill` (`import infill`).

## 1. System overview

```
 MCP clients (Claude Code, Cursor, …)              Browser app (TypeScript)
                                                            │
            │  MCP over Streamable HTTP                     │  REST + WebSocket
            ▼                                               ▼
┌──────────────────────── App server (TypeScript / Node) ─────────────────────────┐
│  MCP endpoint · REST API · WebSocket events                                     │
│  Workspace service: projects, files, params, checks,                            │
│                     links, versions                                             │
│  Store: SQLite, + blobs (meshes, exports) in a folder                           │
│  Geometry client: a worker per project, each in a sandbox, limits, restarts     │
│  Agent renderer: headless Chromium + shared scene package → PNG                 │
└────────────────────────────────────┬────────────────────────────────────────────┘
                                     │  RPC: JSON lines over stdin/stdout
                                     ▼
┌─────────────── Geometry workers (Python; one job at a time each) ───────────────┐
│  build123d + infill   · runs model.py · keeps the last build in memory          │
│  tessellate · measure / query · printability · design checks ·                  │
│  link descriptors · export 3MF/STEP/STL                                         │
│  No access to the store: files go in, results (and export files) come out.      │
│  Sandboxed: no network, no files outside scratch, memory and time limits.       │
└─────────────────────────────────────────────────────────────────────────────────┘
```

**The two zones:**

- **TypeScript server (trusted).** It owns all state and never runs agent-written code.
- **Python workers (untrusted).** They run the model scripts and do everything that needs real B-rep geometry, but hold no state worth protecting.

Local and hosted servers differ only in how the workers are isolated: every worker starts in a sandbox (macOS's locally, an E2B sandbox on infill.build, or a container) with no network, no files beyond its own scratch folder, and memory and time limits; export files come back over the protocol (see the geometry client below).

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
- **Users and sign-in:** Better Auth (`auth.ts`). Its `user` table, in the store's database, is the user model; projects store its user ids. It always runs: a built-in local user (`local@infill.invalid`, no password) owns everything and nobody signs in, until `INFILL_SIGN_IN=1` requires sign-in. Then people sign in on the web app's `/sign-in` page (email and password, or GitHub and Google where configured), the browser API and WebSocket take the Better Auth session from the cookie (401 without one, which sends the workbench to `/sign-in`), and `routes/auth.ts` forwards `/api/auth/*` and the OAuth discovery documents to Better Auth. MCP clients sign in through OAuth 2.1 with Better Auth as the authorization server: `mcp()` (sign-in and consent pages are the web app's `/sign-in` and `/consent`), `cimd()` for client ID metadata documents, `jwt()` for access tokens. Every route that acts for someone resolves the caller first (`app.authenticate`, in `plugins/authentication.ts`), and then the project: `Workspace.resolveProject(user, ref)` for an agent (the user's own projects and those shared with them to edit, by id or name), `Workspace.openProject(user, id, access)` for the browser. A project's owner may do anything with it; someone it's shared with may view it, or edit it as its owner does without sharing or deleting it (each `/api/projects/:id` route says what it needs in `config.access`: `view`, `edit` by default, or `own`). A project the caller can't see is a 404, like a missing one; one they view but may not change answers 403.
- **Sharing:** the owner shares a project with email addresses (`project_members`, `routes/projects.ts` `/members`), to view or to edit (the `role`, which only `PATCH /members/:email` changes: inviting an address again leaves it), and each new address gets an invite email. The account whose verified address matches takes the invite the first time it opens the project or its project list (`members.ts`: case-insensitive, and Gmail's dots and `+tags` don't count), however it signs in: a password, Google or GitHub. Answers and emails are the same whether an address has an account or not. Changes to a project reach everyone it's shared with live; removing someone sends their open pages `project.removed`. A viewer sees the project as last built: `detail()` gives them the latest version's files, no `agentEdits` and no failed build's error, and the events of unbuilt work (`files.changed`, agents' `activity`, a failed build's error) go only to those who may edit it when they are sent. Agents stay on their user's own projects. An editor's agents reach the project as the owner's do (`list_projects` says who shared it); a viewer's don't. Builds count toward whoever starts them (`config.limits.builds`); storage, sandboxes and usage toward the owner. Names are stored on one line (`names.ts`), and agents read other people's in quotes, so nobody's name passes for "the user" or adds a line of its own.
- **Schemas:** Zod, which the MCP SDK already uses for tool inputs. Routes declare their params, query, body and replies as zod schemas through `fastify-type-provider-zod`: requests are validated before the handler runs and typed inside it; replies are typed, checked and stripped of fields their schema doesn't name. The reply schemas live in `packages/schemas`, so the web app reads the same types.
- **API conventions:** status codes say what happened: 201 with a `Location` for a new link or export, 204 with no body for a delete, 404 for anything that doesn't exist or isn't the caller's (a `NotFoundError`, also for unknown `/api` routes). Replies carry the thing itself, without `ok` wrappers; the `ok` in build replies says whether the build succeeded, since a change that builds badly is still saved. Errors are RFC 9457 problem details (`application/problem+json`): `title` the status phrase, `detail` the message to show, `code` a stable name for programs (`bad_request` and `invalid_request` 400, `sign_in_required` 401, `forbidden` 403, `not_found` 404, `conflict` 409 with the file as it is now, `internal` 500). `GET /api/openapi.json` describes the browser API as OpenAPI 3.1, generated from the route schemas by `@fastify/swagger` (`openapi.ts`); MCP, the WebSocket, Better Auth and the pages are left out.
- **Workspace service:** projects, files, parameters, checks, links and versions. All writes go through it, and each write emits an event to the browser.
    - Each project has a working revision and a build status. It has separate queues for file access and builds. A build captures files, overrides and printer settings together, then releases the file queue while CAD runs. Agents can read and edit the next revision during a build. A file batch and its revision commit together. A successful new version clears the running status in its own transaction. Startup marks interrupted attempts failed.
    - MCP edits require the revision from `view` or the preceding edit. Browser file saves compare the original text per path, and restores pass a working revision. `changes_since` is an independent replay cursor alongside the shared `since_last` notices.
    - Project detail includes only the latest version in `versions`. Fetch history with `GET /api/projects/:id/versions?before=N` (50 entries per page) and saved checks and profile with `GET /api/projects/:id/versions/:seq`. `GET /api/projects/:id/compare?from=N&to=M` returns the changes between two saved versions. The browser waits for the selected mesh and pins exports to its sequence.
- **Edit tools:** str_replace, insert, etc. are implemented here. They're plain text operations and never need Python.
- **Geometry client** (`geometry.ts`, `sandbox.ts`):
    - a Python worker per project, running one job at a time, so a script can't see another user's work. Workers start when first needed, and stop when idle (locally) or pause (hosted);
    - each worker starts in a sandbox (`INFILL_SANDBOX`): `macos` (the default on a Mac: Seatbelt through `sandbox-exec`; no network, no other programs, writes only in the worker's scratch folder, no file contents from the home and temporary folders beyond Python's own), `docker` (a container per worker from `worker/Dockerfile`: no network, read-only file system with a tmpfs as scratch, memory, CPU and process limits, optionally gVisor with `INFILL_WORKER_RUNTIME=runsc`) or `off`. The worker gets a minimal environment, none of the server's variables.
    - inside the worker, an audit hook (`guard.py`) turns what the sandbox blocks into errors the agent can act on ("Model scripts can't use the network"), while model and query code run. It is not the boundary: scripts can switch it off; the sandbox still holds then (`npm run isolation` checks both).
    - results kept between builds (`reuse.py`): a full build reuses the last one's mesh, print checks and joint checks for every part and pair of parts whose exact geometry, relative position and settings are the same, so editing one part checks that part. Pairs that fit together the same way are checked once. They live in the worker's memory, so they last through a pause and go when the worker stops;
    - limits per job: time (`INFILL_BUILD_TIMEOUT_MS`, 120 s) and memory (`INFILL_WORKER_MEMORY_MB`, 2048; watched here and checked against the worker's peak after each job, or the container's own limit). Over a limit, the worker is stopped and the job fails with a message saying which; it restarts on the next job and rebuilds from the stored files.
    - print estimates (`estimate`) are the one job that can be stopped without stopping the worker: when another job arrives, the server sends `{"cancel": id}`, and the worker ends its slicer and answers that it was interrupted;
    - exports come back over the protocol and are written here: the worker shares no folder with the server
- **Store:** SQLite through Kysely (`db.ts`): one Kysely instance over Node's built-in `node:sqlite` (Better Auth's `NodeSqliteDialect`), shared with Better Auth, so both use one connection. Our tables are typed (`Database` in `db.ts`) and every query goes through the query builder; the `Store` is async, so another dialect (Postgres) can go underneath. File snapshots are JSON in the database; there are no stored thumbnails (the project cards render theirs in the browser).
    - **Blobs** (`blobs.ts`): what the database points at but doesn't hold, behind one interface (`BlobStore`: put, get, stat, list, delete, delete a prefix), so where they live is a setting. `FsBlobStore` keeps them in the `blobs` folder, a key's names as its path, written to a temporary file and renamed into place, and refuses new ones below 2 GB of free disk (they come from the worker; the database on the same disk needs room). Object storage is another implementation of the same interface, for when there's more than one app server. Keys are names of letters, digits, `.`, `-`, `_` and `+` joined by `/`, never starting with a dot, so none leaves the folder.
    - A version's **mesh** is a blob (`meshes/<project>/<seq>.json`), sent to the browser as stored: meshes are almost all of a project's data (hundreds of KB a version, where the rest of a version is a few KB). The mesh is written before its version's row, so a failed version leaves a mesh that the next one replaces, and a mesh is served only when its version exists. Deleting a project deletes its rows, then its meshes.
    - **Exports** are blobs too (`exports/<project>/<token>/<name>`, `exports.ts`): each has a link that needs no session (the token is the key, since Bambu Studio and agents download it) and lasts a day, by the blob's age; deleting the project removes them.
    - Every project has an owner (`projects.owner_id`, a Better Auth user id) and the addresses it's shared with (`project_members`: the address, its match key, the role, and the account that took the invite); each project has its printer and material (`projects.printer`, `projects.material`); per-user data has its own tables: `user_settings` (the default printer and material for new projects) and `agent_cursors` (the `since_last` cursor per user and project). The edit lock is columns on `projects`.
    - `tool_calls` records every MCP tool call: its arguments, its result (text as it was, up to 32 Ki characters each for arguments and combined result text; images only by their size), whether it worked and how long it took. A call goes with its project; one on no project goes with its user. New calls expire their arguments and results after 30 days on the next hourly sweep triggered by a call. Metadata remains. Existing records have no expiry.
    - `usage_days` adds up what each user's projects used, per day (UTC) and kind: every worker job by its method (`build`, `preview` for a build without checks, `export`, `query`, …) with the time the worker took, and `sandbox` for the time a hosted sandbox ran, which is what E2B bills. The geometry worker reports both as they end (`onUsage`), and they count towards the project's owner. Each version records the bytes it stores (`versions.bytes`: its mesh and its JSON). `npm run usage` prints the totals per user.
    - `estimates` keeps what each version's plates take to print, by plate and print settings, including the plates that are too complex to say. A version never changes, so neither does its estimate; they go with the project.
    - **Limits per user** (`config.limits`, each a setting, `0` for none; a server only its own machine reaches has none by default): how many projects a user has, how many builds that save a version they start in 10 minutes (counted in memory, `limits.ts`), what their versions store, and how many of their projects have a hosted sandbox running at once (`RunningSandboxes` in `e2b.ts`). The first three are checked in the workspace before anything changes, so a refused build saves nothing and counts for nothing; they apply to the project's owner, like usage. A refusal is a `LimitError`: its message says which limit and what gets the user going again, the browser API answers 429 with code `limited`, and an agent gets the message as the tool's error. The limits are there against abuse, not to hold anyone's work back, so there are two ways past them. `limit_exemptions` lists the accounts they don't apply to (`npm run limits -- lift <email>`, `restore` to undo; the server asks the table each time, and a provider hears no owner for such an account's projects, so its sandboxes count one by one). And the account page shows the limits with what the account keeps (`GET /api/limits`) and takes a request for higher ones (`POST /api/limits/request`, three a day per account), which is an email to `INFILL_LIMIT_REQUESTS_TO` with a Reply-To of the person asking; every refusal says where to ask. Nothing about a request is stored.
    - Schema migrations: Kysely's migrator records them by name (`kysely_migration`); they're append-only, and the ones with several steps run in a transaction of their own (Kysely doesn't wrap DDL on SQLite). Better Auth migrates its own tables first, because ours reference its `user` table.
    - **Rolling back** one version has to work, always: every deploy leaves a database that the version before can still run on. That covers what's stored, the tables and the JSON in them, not APIs. An older version starts on a database with later migrations than it knows, leaves them alone, and the next upgrade runs only what's new; an unknown migration among the known ones, a missing one or a wrong order is still an error.
        - **Changing what's stored takes steps, each in a deploy of its own.** First add the new structure, and have the code use it while it keeps the old one filled. Then stop using the old one, writes included, with a migration that only marks this (`stoppedUsing`). Then remove it, in a migration whose `needs` names that mark. Something nobody replaces skips the first step. `db.ts` has the rule in full.
        - **The database says who is too old for it.** `required_migrations` holds the marks that removals needed. A version that doesn't know one of them still uses what's gone, and refuses to start with a message that says so, before it reads or writes a project.
        - **What checks it:** `npm run owners` fails on a migration that removes or tightens a column without such a mark. With `--previous <git ref>` it also has that version's own code open the data the test made, read every project and version, and save to them; CI does that with the commit before (the pull request's base), and skips it when the server, the schemas and the worker are the same. It can only see data the test makes, so a new kind of stored value needs a case in `owners.ts`. `deploy/deploy.sh` refuses a version with a removal the live version has no mark for, which can happen when several merges go out in one deploy.
    - Local location: `~/Library/Application Support/Infill/` on macOS, `$XDG_DATA_HOME/infill` elsewhere (`INFILL_HOME` overrides)
    - Hosted: the same SQLite file and blobs folder on a disk that outlives deployments, backed up every night on the server and off it (`deploy/backup.sh`).
    - **Kept portable, so that moving to Postgres is a dialect switch.** Schema and migrations stay database-agnostic:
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

A long-lived Python process per project, sandboxed and running one job at a time. The worker caches the latest shapes. Ordinary queries run on isolated copies. Queries that can access model globals or helpers detach the build from the cache to prevent mutations through aliases. The query timeout allows a full build plus 60 seconds. Version digests record the scheme and CAD library versions, with separate hashes for solids and placements, and for print layout. A change to solids or placements under the same scheme and libraries blocks the operation. A model with an `offset` is the exception to exact comparison: OCCT returns its faces in a random order and its numbers with other last digits, so the worker puts the faces in order by place (`ordered.py`), and the digest holds measurements that may differ by a thousandth of a millimetre (`measured.py`). build123d's selections, such as `edges() - edges()`, keep their order too. Digests that start with `v4` have their offsets in order. An older version is rebuilt with the face numbers OCCT gives, since its saved links go by them. For legacy versions, library upgrades or layout changes, the server compares the regenerated mesh and instances with the saved version. On success it persists the new digest and retains any differing original plate layout for export. Every method gets the files, the param overrides and the printer profile. RPC methods:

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
- **Hosted,** a worker runs in an E2B sandbox (`INFILL_SANDBOX=e2b`): a VM per project with the internet blocked, started from a template that holds it running, paused when idle. The template (`npm run sandbox:template`) saves the worker while it runs, so a new sandbox has it ready, and the server attaches to its stdin and stdout through E2B's command API (`e2b.ts`), with the same protocol as a local worker. A sandbox pauses 30 s after its last job, and the next job resumes it. It holds nothing the server doesn't have, so losing one costs one rebuild.

### Helper library `infill` (imported by model scripts, lives in the worker)

- **`infill.param()`, `infill.Part`, `infill.ReferencePart`, `part.at()`, `infill.Joint`, `infill.Assembly`:** parameters, printed parts with their print orientation, reference parts (what the design fits around, not printed), instances, joints. `model()` returns the assembly. This is the metadata layer, written as plain code.
- **`clearance("sliding" | "snug" | "press" | "loose")` and `profile()`:** read the project's printer and material profile, which the server passes in with each build.
- **`interference(a, b)` and `distance(a, b)`:** measure between shapes, in models and in `query`.
- **`infill.check`:** the design checks a project's `checks.py` declares ([checks.md](checks.md)).

The `docs` tool is the reference for all of it, and `npm run check-docs` runs every example in it.

### Repository layout (monorepo)

```
apps/server       Fastify server: MCP, API, WebSocket, store, geometry workers, agent renderer
apps/web          TanStack Start app (React, TanStack Router + Query, Tailwind, shadcn/ui)
apps/site         the public site: landing page, docs (Markdown in src/docs/content) and legal pages, mounted by apps/web's _site routes
packages/scene    shared three.js scene, used by apps/web and the agent renderer
packages/schemas  Zod schemas: tool inputs, build results, events
packages/ui       the shared theme and components of apps/web and apps/site
packages/emails   the account emails, as React Email templates
worker/           Python geometry worker + infill helper library
deploy/           the production image, compose file, deploy and backup scripts
```

### Running it

infill.build runs one container image, built by CI from `main` and deployed by hand ([deploy/](../deploy/README.md)). For development, `npm install` and `npm run dev` from a checkout; [development.md](development.md) lists what has to be installed first, and [uv](https://docs.astral.sh/uv/) sets up the workers' pinned Python environment on first run.

## 3. Project model

```
project
├── model.py            # build123d script, the source of truth for geometry
├── *.py                # optional helper modules
├── checks.py, checks/  # design checks, run on every build
├── links               # immutable pointers to geometry (see §6)
├── settings            # printer, material and print settings
└── versions            # snapshots, one after another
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

### Checks

A project's `checks.py` (or files under `checks/`) holds what has to stay true: size limits, hole spacing, wall thickness, supports, custom geometry assertions. They run on every build, and each version saves their report. See [checks.md](checks.md).

### Versions

- **Created on:** every successful build, and every committed human change (slider release, code build, restore, printer change).
- **Each version stores:** a file snapshot, the summary, the author, the printer profile it was built with, the build result (parts, params, checks, plates) and the mesh.
- **Failed builds** save no version; they show in the activity feed.

## 4. MCP tool API

| Group                        | Tools                                                                                               | Notes                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project                      | `list_projects`, `create_project`, `get_project`                                                    | Creating builds nothing and returns at once; the agent writes the model with `create`. Every other tool takes `project`: the server keeps no state per connection. |
| Edit (text editor semantics) | `view`, `str_replace`, `insert`, `create`, `undo_edit`                                              | Each edit takes the working `revision` and returns the next one. Edits only change text; nothing runs until `build`.                                               |
| Build and inspect            | `build(summary)`, `render`, `query(code)`                                                           | Renders come from the shared scene package, so they look like your viewport. `render(link=…)` shows the view a link was made from.                                 |
| Context                      | `resolve_link(url)`, `changes_since(project, after)`                                                | `resolve_link` turns a link you pasted into its project, version, entity descriptions and a highlighted render. There is no implicit "current selection" (see §6). |
| Checks                       | `list_checks(project, version?)`                                                                    | Checks are files: the agent writes `checks.py` with the edit tools.                                                                                                |
| Versions                     | `list_versions`, `revert`, `compare_versions(project, from_version?, to_version?, render?, views?)` | `compare_versions` reports part, placement, parameter, printing and check changes between two saved versions, with a review URL and optional paired renders.       |
| Output                       | `export`, `open_in_slicer`                                                                          | 3MF or STL per plate, STEP of the assembly, behind a download link that lasts a day.                                                                               |
| Output                       | `estimate_print(project, version?, plate?, compare?)`                                               | About how long a plate takes to print and its filament, also with other print settings.                                                                            |
| Knowledge                    | `get_printer_profile(project)`, `set_print_settings(project, quality, …)`, `docs(topic)`            | The model API, joints, print orientation, design checks, a build123d cheat sheet, printing rules and pitfalls.                                                     |

### What `build(summary)` is

The agent's "run it and show me" button.

**Why edits and builds are separate:**

- Edit tools only change the script's text.
- The agent often needs several edits before the script is runnable again, so it makes them and then calls `build` once.

**What a call does:**

1. Sends the current files to the Python worker, which runs the script.
2. Runs the print checks and the project's design checks on the result.
3. If it succeeded, saves a new version, with `summary` as its timeline label ("Added M3 counterbores to mounting tabs"), like a commit message.
4. Pushes the new model to the browser.
5. Returns everything the agent needs to judge its work:
    - errors with line numbers, when the script failed
    - a headline: `OK`, `OK with N warnings`, `CHECKS INCOMPLETE` or `PROBLEMS`
    - each part checked in its print orientation: size as printed, whether it fits the build volume, overhangs and whether it needs supports, the thinnest wall
    - the instances, a verdict per joint, and what goes on each plate
    - the design checks that failed or changed
    - `since_last`: what the user changed since the agent's previous call
    - a 4-view render of the assembly, plus plate 1 when it looks different

### Pushing context through tool results

An MCP server can't put anything into the agent's context unasked: its notifications (in 2026-07-28 on a `subscriptions/listen` stream the client opens) tell the client that a list or a resource changed, not the model what the user did. Instead, every tool result carries a `since_last` block listing changes the human made to the project since the agent's previous call: parameter changes, code edits, reverts. The agent is editing those same files, so it has to know about them. Selections are deliberately left out (see §6).

### Server instructions

The workflow reaches the agent through the MCP `instructions` field: pick or create a project and give the user its link, read and edit `model.py`, build after each batch of edits and read the whole result, verify with `render` and `query` when unsure, add design checks for lasting constraints, review the changes with `compare_versions`, and report what was made with the assumptions behind it.

## 5. Key flows

**A. "Make a wall bracket for my 32 mm pipe, 3 mm screws."**

1. The agent asks only what it can't safely guess, and adds design checks for the constraints that have to last.
2. It creates `model.py`, then edits and calls `build` repeatedly; each build appears live in the browser.
3. It fixes problems until the checks pass, then reports with its assumptions.
4. You click Open in Bambu Studio.

**B. "Make this face 2 mm thicker."**

1. You click a face and press ⌘L. The server stores a link record and copies it to your clipboard.
2. You paste it into your agent's chat with your instruction. The agent calls `resolve_link`, edits and builds.

**C. Slider tweak.** Previews run while you drag. On release, the default is rewritten, a version is saved, and the agent sees it in `since_last`.

**D. Human code edit.**

- **When the agent is idle** you can save drafts in Monaco and build a version separately.
- **While the agent is mid-change:** a strip says so; untouched files follow its edits live, and your next edit takes over.
- **Conflicts:** `str_replace` fails if the text changed underneath.

## 6. Links: how you point the agent at geometry

Clicking in the UI only selects things on screen. It never changes what the agent sees. To point the agent at something, you hand it a **link** explicitly, the way Figma's remote MCP server works from copied layer links, not from the current selection.

**Rule:** neither follows the other implicitly. The agent names the project on every call, and the UI never switches project for the agent.

### Making and using a link

1. Select faces, edges or vertices, then **Copy link** (⌘L or right-click).
2. The server stores an immutable link record and puts readable text plus a URL on the clipboard:
   `Body · top face (planar, +Z, 60×40 mm) http://localhost:7777/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f`
3. You paste it into your agent's chat with your instruction ("make this 2 mm thicker").
4. The agent calls `resolve_link(url)` and gets the project, the version the link was made on, the entity descriptions, and a render with the entities highlighted.
5. Opening the URL in a browser shows the same thing highlighted, for the project's owner.

### Link record

```
id: 019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f · project: Bracket · version: v17
entities:
  - part: Body · type: planar face · normal: +Z · area: 2400 mm² · center: (0, 0, 20)
    bbox: 60×40 · adjacent: 4 side faces · selector hint: body.faces().sort_by(Axis.Z)[-1]
camera:      the view the link was made from
```

Entities are stored as descriptions, not raw IDs, because IDs change on every rebuild. If the model has changed since the link was made, the worker re-matches each entity in the current version and reports anything it couldn't find.

### Why links rather than implicit selection

- **Explicit:** the agent acts on what you handed it, not on whatever happens to be selected when it reads the state, which may have changed by then.
- **Several at once:** one message can carry several links ("make _this_ match _that_").
- **Not tied to one window:** works with several tabs, projects or agent sessions at once.
- **Stays in the conversation:** the link sits in the chat history, so it's still meaningful later.

## 7. Local and infill.build

infill.build and a server on your machine run the same code; only the configuration differs. [deploy/README.md](../deploy/README.md) has how infill.build is set up and operated.

| Concern          | Local (development, self-hosting)                                                                                   | infill.build                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| App server       | one built-in user unless sign-in is required; answers only to its public URL and localhost                          | one instance, sign-in required, every project owned and access-checked                      |
| Storage          | SQLite through Kysely with file snapshots in it; meshes and exports as files (blobs), exports behind day-long links | the same, on a volume that outlives deployments, with nightly backups on and off the server |
| Geometry workers | a Python worker per project, in macOS's sandbox: no network, files only in scratch, memory and time limits          | a Python worker per project, in an E2B sandbox with the internet blocked                    |
| Agent renderer   | the installed Google Chrome, headless                                                                               | Chromium in the app's container, software rendering                                         |
| Agent            | over MCP, as the built-in user (or signed in over OAuth with sign-in required)                                      | over remote MCP, signed in over OAuth                                                       |
| Slicer handoff   | Bambu Studio's link to the export, presets from the installed Bambu Studio                                          | the same link, presets from the image (a pinned Bambu Studio release)                       |
| Links            | `INFILL_PUBLIC_URL/l/<id>`, only for the project's owner                                                            | `https://infill.build/l/<id>`, only for the project's owner                                 |

**One server process.** Per-project build queues and undo stacks are in memory in `Workspace`, events go through an in-process bus, and the 10-minute build count is in memory too. The MCP endpoint keeps no session, but the server as a whole does, so one instance runs.

**Why E2B for hosted workers.** Every build and `query` runs code an agent wrote, so the sandbox is the security boundary. A VM per project is stronger isolation than containers that share the host's kernel, and E2B runs them billed per second, with pause and resume fast enough to keep one per project. Containers, optionally with gVisor (`INFILL_WORKER_RUNTIME=runsc`), are the fallback: the `docker` launcher uses the same worker image, and CI runs the isolation test in gVisor every week.

## 8. Implementation notes

Details that the sections above leave out.

- **Renders.**
    - The server drives your installed Google Chrome through `playwright-core`, so no browser download is needed. It falls back to Playwright's Chromium, then software rendering (SwiftShader).
    - The render page (the web app's `/render` route) is built from the same scene package as the viewport. Renders happen synchronously into a canvas with `preserveDrawingBuffer`, so there is no wait-for-frame timing issue.
    - Front, top and right views are orthographic and annotated with dimensions and axis triads. Shadows are off in them, because a projected shadow reads as geometry.
    - A `bottom` view exists for overhangs: they face down, so top and side views never show them. `render(overhangs=true)` uses it automatically.
- **Overhang check** (worker, `checks.py`).
    - It works on the same tessellation the viewport shows. Triangles resting on the plate are ignored, with a 1° tolerance so 45° chamfers don't count.
    - Each flagged face is classified as narrow (strip ≤ 3 mm: small holes, grooves, lips; reported as "usually bridges") or major.
    - A fully overhanging face's strip width is estimated as 2 × area / perimeter, which handles U-shaped and annular faces correctly.
- **Thin-wall check.** Rays are cast inward from sample points. A hit only counts if it lands on a surface facing back toward the start (dot product < −0.7), which removes false readings at chamfers and fillets. Samples are spread evenly by area (large triangles are subdivided), then two finer passes search around the thinnest readings.
- **Printer profile.**
    - Printer (A1 mini, A1, P1S, X1C, H2D) and material (PLA, PETG, ABS/ASA, TPU) are picked in the browser, per project (above the editor's export buttons), with how it prints. The projects page holds the user's default, which new projects start with; changing it leaves existing projects alone.
    - Every build sends the profile to the worker, and each version records the profile it was built with.
    - Changing the profile makes the next build produce a new version even if the files are unchanged.
- **`query`** runs REPL-style: it returns printed output plus the value of a trailing expression. Shapes and lists of shapes are summarized with their bounding boxes.
- **`docs`.** `npm run check-docs` executes every code example in its topics through the worker.
- **Picking** (scene package, `PartScene.pick`).
    - Vertices within 8 px of the pointer win over edges within 6 px, which win over the face under the pointer. Vertex positions are a mesh field (`vertexPositions`).
    - Edges and vertices are matched in screen space, then checked for occlusion with a raycast, so hidden ones are never picked. Raycasting is brute force (no BVH), which is fast enough at the mesh sizes parts have.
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
- **Agent mid-change.** An agent is mid-change while the working files differ from the latest version and the last edit was an agent's (`agentEdits` on the project, with whose agent it is). Nothing is locked: the browser shows a strip, and a person's next slider, save, build or restore takes over, as does the next edit of another person's agent. That records the switch in the agent's change feed and clears its undo history; its unbuilt edits stay in the files (unless it was a restore), so a slider builds them too. A build that saves someone else's unbuilt edits without editing first, an agent's or a printer change, tells their agent which version has them. `undo_edit` undoes only edits by the same person's agents, and none that someone else's came after. A conflicting buffer is still caught by the revision checks. A printer change doesn't rebuild while the agent is mid-change.
- **since_last.** Changes are stored as text in a `changes` table: people's param changes (with file and line), code edits (line ranges plus a short diff), reverts, take-overs and printer profile changes, and agents' builds and reverts. Each row says who made it (`user_id`, and `author`: the person or their agent), and a take-over says whose agent it is for (`to_user_id`). An agent hears its own person's changes as "the user", everyone else's by name in quotes ("“Dana” built …", "“Dana”'s agent took over …"), and nothing its own person's agents did. Versions name who made them the same way (`versions.author_id`). The store keeps one cursor per user and project (`agent_cursors`), so it needs no MCP session; every tool result about a project, including errors, starts with the changes there since the agent's previous call on it. The first call on a project starts from that moment. Two agents acting for the same user on one project share the cursor, so only the first to call hears about a change. Failed human builds are reported as such ("the build FAILED (NameError …), so no version was saved and the files contain the broken edit").
- **Measure and section.** Measure (M) snaps to vertices and the centers of circular edges (hole spacing), else to the surface or the section plane; it shows the distance in the scene and ΔX/ΔY/ΔZ in a panel. The section control picks the axis, moves the plane within the model's bounds and can flip which side is kept.
- **Timeline.** Older versions can be restored from the History tab or the "Viewing vN" bar; a restore is a user version and shows up in `since_last`.
- **Testing.** `INFILL_WEB_DIST` points the server at another build of the web app, so a test server can run a new UI while another server keeps serving the old one. `npm run smoke` drives links, previews, slider releases, code saves (including a stale one), a take-over and a revert through the browser API, and checks what the agent sees. `npm run ui-smoke` drives the web app itself in headless Chrome.
- **Worker modules.**
    - `design.py` normalizes a script into parts, instances and joints: `model()` returns an `infill.Assembly` (or one `infill.Part`); a script without `model()` is an error. API misuse (an ambiguous joint end, duplicate names, a list returned) is reported like a model error, at the script line that created the object.
    - `printability.py` rotates each part so `print_down` faces the plate, centers it and drops it to z = 0. Overhangs are judged on the tessellation moved into that frame; walls are measured as modeled. A part over 50 mm tall and 8 times as tall as what it stands on is wide gets a warning that suggests a brim, unless the print settings have one. Locations are reported in model coordinates with a description ("roof of a horizontal hole ⌀8 at x −20..20, z 14.9..16").
    - `assembly.py`: overlaps (problems), touching without a joint under 0.05 mm (warnings), and joints. Round fits pair a convex and a concave cylinder on the same axis that overlap along it; concave is decided from the face's outward normal, since face orientation alone is wrong for left-handed parametrizations (teardrop holes). Flat fits judge all gaps between facing planar faces, with resting contact reported separately: where there are walls on both sides, half the total play has to match the fit or leave clear room (0.1 mm more), so a tab that fits in height can't hide a slot that is too wide. A `press` joint is judged on its own: it has to be line to line or squeezed in every direction with walls on both sides, except at the ends of a part 3 times longer than its grip. Its parts may overlap up to 0.2 mm per side, measured from points on each part's surface inside the other to the nearest surface facing it, so any shape works (crush ribs, a square or tapered peg); a squeeze with nothing tight opposite it is a misplaced part. Deeper, or in any other joint, an overlap is a problem. The hinge sweep moves `a` plus everything pressed, glued or screwed to it.
    - `plates.py`: shelf packing per material, 5 mm apart, each plate's block centered on the plate. Long sides go along X, or along Y on a printer whose bed moves that way (`movingBed`): the bed's jerks then push along a tall part's deeper side. The flag is in the profile stored with each version, so versions built without it keep their plates.
- **Mesh payload.** Part meshes stay in the part's modeled frame; `instances` and `plates` carry row-major 4 × 4 matrices. The scene bakes each placement into its own arrays, so picking, overlays, labels and section caps work unchanged in both layouts. Picks carry the instance name (`EntityRef.instance`); links and the selection panel name the instance ("Tile #2 · top face"). Entity coordinates stay the part's own.
- **Views.** The assembled view has an endless floor grid at z = 0 (a shader that fades with distance, fainter from below) and quiet overall width, depth and height guides on the sides facing the camera; agent renders leave the guides out. The plate view shows the plate with its size along two edges and frames the whole plate; `render(zoom=2)` gets closer.
- **Printer changes.** Each project has its printer, material and print settings, above the export buttons; changing them goes through a dialog, then rebuilds the project as a user version ("Rebuilt for Bambu Lab A1 mini · PLA"), so plates, clearances and exports match the selection. The change is reported in that project's `since_last`; the rebuild is skipped while the agent has unbuilt edits (its next build uses the new printer). It counts toward the limits like any build, and past them the change is refused. The projects page holds the default for new projects, which isn't news to agents.
- **Print settings.** A project has a quality (standard, fine or strong) and may set walls, wall type, infill density and pattern (a few of Bambu Studio's, `INFILL_PATTERNS`) and brim on top of it; everything else is the slicer's. The dialog has these under **Advanced**, next to the preset's own values (`PRESET_VALUES`). `makeProfile` turns the quality into one of the printer's own Bambu Studio presets (`PRINT_PRESETS` in `packages/schemas`) and stores both the choice (`profile.print`) and what it comes to (`profile.process`) with each version, so an export has the settings its version was built with. The H2D's strength preset has no more walls or infill than its standard one, so Infill adds them. Agents set all of it at once with `set_print_settings`: what they leave out goes back to the preset. That rebuilds the latest version, unless there are unbuilt edits.
- **Export.** 3MF and STL hold one plate (default plate 1); STEP holds the assembly as placed, or one plate. The browser exports the plate on screen. For a Bambu printer the 3MF is a Bambu Studio project: `worker/src/infill_worker/bambu.py` takes the printer, process and filament presets from the installed Bambu Studio's system profiles (or `INFILL_BAMBU_PROFILES`; the worker image carries a pinned release's, from Bambu Studio's repository) and writes them flattened into `Metadata/project_settings.config`, so the project opens on those presets. What the project sets besides is written over them and named in `different_settings_to_system`; Bambu Studio resets anything not named there. `npm run isolation` checks that the pinned release has every preset, with the values the app shows for it. Without the profiles, or for a material Bambu has no preset for, it writes a plain 3MF.
- **Print estimates.** How long a plate takes to print and how much filament it needs come from slicing it in the worker: `slicer.py` runs a pinned PancakeSlicer release (`worker/get_slicer.py`, checked by its hash) with the printer's, quality's and material's presets from the slicer's own catalog and what the project sets on top. No supports are added. The app shows the numbers above the export buttons, always as approximate, and agents get them from `estimate_print`, which can also compare up to four other settings without changing the project. An estimate gives way to any other job of its project, and is asked for again after it. One that needs more than 90 s or 1200 MB is given up, and the plate has no estimate. The app starts one by itself only for the latest version. The release is for x86-64 Linux: a worker without it (locally on a Mac, or a container on ARM) says so, and the app shows nothing.
- **`query`** gets the model's own module globals (helper functions, constants, `infill`), plus `instances`, `printed` and `assembly`.
- **Part kinds.** Every part has a kind: `printed` (`infill.Part`) or `reference` (`infill.ReferencePart`, a thin subclass). The assembly checks, the meshes, picking, links and `query` treat all parts alike. What is about printing asks for the kind: `check_printing`, the plates and every export take printed parts only. The build result has one `parts` list, in the model's order; only a printed part's summary has print facts, so code that reads them narrows by kind first (`printedParts`, `isPrintedPart` in `@infill/schemas`). A mesh says its kind only when the part isn't printed, so the meshes of printed parts stay as saved versions have them; the scene draws a reference part see-through and frames it, while the dimension guides and the size in a render's caption measure the printed parts. The geometry digest includes kinds only when some part isn't printed, which keeps the digests of versions saved before, and versions saved before kinds read as all printed. Another kind of part that isn't printed (bought hardware: screws, magnets, bearings) would be one more kind with its own rules.
- **Build render.** The assembly by default; plate 1 (iso and top) is added when a part prints in another orientation or an instance is rotated.
- **Fixtures.** `npm run smoke` builds a hinged box, a pipe bracket and a box with its lid (`apps/server/scripts/fixtures/`).
- **Locale.** Native exporters reset the process locale to C, which made Python write project files as ASCII under some environments; the worker writes them as UTF-8 explicitly.

## 9. Planned

- **A community of models:** remixing someone else's project, and public model pages rendered on the server beside the client-only workbench.
- **More than one app server:** shared build queues, events through a pub/sub, no undo stack in memory, Postgres under the same queries, and object storage behind the blob interface.
- **A render service of its own:** today Chromium runs in the app's container, one render at a time.
- **Printers beyond Bambu Lab:** profiles and slicer handoff for other makes. Exports already work in every slicer.
- **Print helpers in `infill`:** teardrop holes, counterbores and countersinks, nut traps, a chamfered base edge, text, and threads and fasteners from bd_warehouse.
- **Imports:** STEP, STL and 3MF as geometry to design around, and photos as context for the agent.

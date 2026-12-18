# Infill

[infill.build](https://infill.build) · An agent-driven CAD workbench for 3D printing. You describe what you want; your AI agent writes the model as a [build123d](https://github.com/gumyr/build123d) script through Infill's MCP tools; you watch every build live in the browser and send the result to your slicer.

## Get started

1. Sign in at [infill.build](https://infill.build).
2. Connect your agent. For Claude Code:

    ```bash
    claude mcp add --transport http infill https://infill.build/mcp
    ```

    Any other MCP client works too: add `https://infill.build/mcp` as a remote (streamable HTTP) server. The first time, your agent opens the browser for you to sign in. [Connect your agent](https://infill.build/docs/connect-your-agent) has the setup for Claude, ChatGPT, Codex, Cursor, VS Code, Gemini CLI and others.

3. Ask it something like _"Design a wall bracket for a 32 mm pipe with two M3 screws."_ Your agent gives you the link to the project; open it to watch it build, point at faces, drag parameters, and export when it's ready.

## How it works

```
Your agent ──MCP──▶ Fastify server (TypeScript) ──JSON lines──▶ Python worker per project (build123d, sandboxed)
                         │ accounts, projects, files, versions (SQLite)
Browser ◀──WebSocket─────┘ live events, meshes
```

- **The agent only edits through MCP tools:**
    - `view` returns the working revision. Pass it as `revision` to `str_replace`, `insert`, `create`, `undo_edit` and `revert`. Each successful edit returns the next revision. On a conflict, read again before editing.
    - `changes_since(project, after)` replays up to 100 human changes. Each client can keep its own cursor.
    - `build(summary)`: runs `model.py` in the worker, saves a version if it succeeds, updates the browser, and returns:
        - errors with line numbers
        - a headline: `OK`, `OK with N warnings`, `CHECKS INCOMPLETE` or `PROBLEMS` (overlaps, parts that don't fit, several solids in a part, blocked hinges)
        - each part checked in its print orientation: size as printed, fits build volume ✓/✗, overhang area and `supports: none / optional / needed`, thinnest wall; locations in model coordinates
        - instances (position, rotation, occupied space), a verdict per joint, and what goes on each plate
        - a 4-view render of the assembly (perspective iso plus orthographic front, top and right, with dimensions), plus plate 1 when it looks different
    - `render`: the assembly or a plate (`layout="plates"`, `plate=n`), section cuts, overhang overlay, face highlights, part labels, single views
    - `query(code)`: Python against the build: `parts` (as modeled), `instances` (placed), `printed` (in print orientation), `assembly`, and the model's own helper functions
    - `compare_versions(project, from_version?, to_version?, render?, views?)` compares saved versions. Defaults to the last two builds. Use the starting and final versions for a multi-build review. The result includes a review URL and structured part, placement, parameter, printing and check changes. Request renders for paired images at the same scale.
    - `list_checks(project, version?)` reports pre-print constraints, measurements, regressions and changed targets.
    - `docs(topic)`: design checks, the model API, print orientation, joints, build123d cheat sheet, printing rules, silent pitfalls. Every example in it is executed by `npm run check-docs`.
    - `get_printer_profile(project)`: the printer and material the project builds for, with fit clearances. Each project has its own, picked in the browser; without a project, the default that new projects start with
    - `resolve_link(url)`: what a link you pasted points at (see below)
    - `create_project` (an empty project, returned at once: the agent then writes the model and builds), `get_project`, `list_projects`, `list_versions`, `revert`, `export` (3MF/STL per plate, STEP of the assembly; the 3MF is a Bambu Studio project with printer, process and filament preselected; returns a download link that lasts a day), `open_in_slicer` (per plate: a link that opens it in Bambu Studio)
    - Every tool takes the project as an argument; the server keeps no state per connection.
    - Every result about a project starts with `since_last` when you changed something there since the agent's previous call on it: slider changes, code edits, reverts.
- **You point, the agent acts.** Click faces, edges or vertices in the viewport (shift-click for more) and press ⌘L, or right-click → Copy link. Paste the text into the chat with your instruction, e.g. _"make this 2 mm thicker"_:

    ```
    Bracket · top face (planar, +Z, 59 × 38.87 mm) https://infill.build/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f
    ```

    The agent calls `resolve_link` and gets the entities described (type, size, normal or axis, a selector for its code), found again in the latest version if the model changed, and a render from your view with them highlighted. The agent never sees what you select otherwise.

- **Projects, then the editor.** The projects page shows every project as a card with a render of its latest version and its print status. Opening a project is always your choice: the browser never follows the agent; the agent gives you the viewer link. In the editor the left panel holds the project and the model tree, the right panel Share, the inspector (Inspect | Checks | History) and Export, and the tools float over the model (V select, M measure, S section, O overhangs, ⌘E code, ⌘\ hide the panels).
- **Model or Print.** The switch at the top left of the stage toggles between the assembled object and its print plates (every copy in its print orientation, with a plate picker when there are several). Switching is view-only: no build, no version. Export and "Open in Bambu Studio" take the plate on screen.
- **Review changes.** In History, choose Compare on the active version. Inspect shows changes. Click a part in the model tree to focus on it. Checks and Export use the After version. Measure switches from Overlay to After and works on one version at a time. Code always shows the working files during comparison. Pick any two versions, switch between Before and After, or use Overlay to see the previous shape as a ghost. Click the model and hold Space for a quick look back. Click a changed part to focus it. Share copies a link to the same version pair for someone with project access. Close comparison to return to your previous view. The versions stay fixed while the agent works. Overlay preserves the part colors on shared surfaces and shows added surfaces in green and removed surfaces in translucent red, with dark diagonal stripes running in opposite directions. Curved surfaces can differ when tessellated differently. Colors show surface changes, not exact material volumes.
- **Adjust the model visually.** Drag a parameter to preview it and release to save a version. Measure (M) snaps to vertices and hole centers. Section (S) cuts along X, Y or Z. History lets you inspect and restore earlier versions.
- **[Design checks](docs/checks.md).** Tell your agent what must fit, for example “Keep the tray at most 120 mm wide and space the holes 60 mm apart.” The agent can add checks that run on each build. Open Checks to see measured values, changes and failures. Ask the agent to adjust or remove a limit at any time. Copy for agent prepares a message to paste into your conversation.
- **Adjust a check yourself.** Use Checks → Add or edit an existing limit. Select a part to measure along its own axes. Keep this value preserves a measurement within a tolerance. Other checks cover wall thickness, copies, plates, supports, printer fit and joints. A failed check leaves the model available for inspection and export. Wall and support estimates cannot guarantee the physical print.
- **For agents.** Read `docs(topic="checks")` for the full Python API and examples. Write `checks.py` or `checks/*.py` with `create` (or edit them) and build. Use one literal helper per line so people can edit it visually. Use `@check` for custom geometry assertions. Inspect `list_checks(project)` before editing and after building. If `unbuiltFiles` is present, the saved results do not describe the working files. Pass `version` for the original report.

    ```python
    from infill import check

    check.width(max=120, description="Fits shelf", key="shelf-width")
    ```

- **Optional code workspace.** Select Code beside Share (⌘E) to open a resizable editor below the model. Create files with nested paths like `components/sizes.py` and import them from `model.py`. Save (⌘S) writes all edits together. Build (⌘Enter) saves and runs them. Compare changes against the last build or search across files (⌘⇧F).
- **Only you can delete a project.** Use the ⋯ menu on a project card (or the project name in the editor); a confirmation lists what goes (all versions, code, links). Exported files stay. Agents have no delete tool, and an agent that still has a deleted project open gets a clear error.
- **Model scripts are plain build123d** plus a `model()` function that says what gets printed and how it fits together ([design](docs/design-parts-assemblies-plates.md)):

    ```python
    from build123d import *
    import infill

    wall = infill.param("wall", 2.4, unit="mm", min=1.2, max=6)
    on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

    def model():
        tray = Box(40, 30, 10, align=on_plate) - Pos(0, 0, wall) * Box(40 - 2 * wall, 30 - 2 * wall, 10, align=on_plate)
        lid = Pos(0, 0, 10) * Box(40, 30, 2, align=on_plate)
        tray, lid = infill.Part("Tray", tray), infill.Part("Lid", lid, print_down="+Z")   # the lid prints upside down
        return infill.Assembly("Tray with lid", [tray, lid], joints=[infill.Joint(lid, tray, "rest")])
    ```

    - `print_down` is the part's own axis that faces the plate. Parts can be modeled anywhere; each copy is put on the plate automatically.
    - `part.at(Pos(...) * Rot(...))` places more copies; count = instances, `spares=` adds print-only extras.
    - Joints (`press`, `snug`, `sliding`, `loose`, `glue`, `screw`, `rest`, `hinge`) are checked: fits against `infill.clearance(kind)`, contact, and a hinge sweep.
    - `infill.ReferencePart("Phone", shape)` is what a mount, case or adapter is for. It sits in the assembly, see-through, and overlaps and joints with it are checked; it gets no print checks and goes on no plate and into no export.
    - `infill.clearance("sliding")` (also `press`, `snug`, `loose`) returns the per-side gap for the project's printer and material.

- **Agent code only runs in sandboxed workers.** The server holds all state and never runs model code. Each project gets its own Python worker in a sandbox (an [E2B](https://e2b.dev) sandbox on infill.build) with no network, no files beyond its own, and memory and time limits.
- **The agent sees what you see.** Its renders come from the same three.js scene package as the browser viewport, run in headless Chromium.
- **Your projects are yours.** Every project has an owner, and nobody else can see it, through the browser or an agent. You sign in on the web, and MCP clients sign in as you over OAuth ([Better Auth](https://better-auth.com)).

## Docs

How to use Infill is at [infill.build/docs](https://infill.build/docs). How it's built:

- [docs/concept-brief.md](docs/concept-brief.md): what Infill is for, and the principles behind it
- [docs/architecture.md](docs/architecture.md): the components, the MCP tool API, links, and implementation notes
- [docs/design-parts-assemblies-plates.md](docs/design-parts-assemblies-plates.md): the model API (parts, instances, joints, plates)
- [docs/hosting.md](docs/hosting.md): how Infill is hosted, the decisions behind it, and what's left
- [deploy/README.md](deploy/README.md): deploying and operating infill.build

## Repository layout

```
apps/server       Fastify server: MCP endpoint, REST API, WebSocket events, SQLite store, worker manager
apps/web          TanStack Start app: React, TanStack Router + Query, Tailwind, shadcn/ui on Radix (add components with npx shadcn add <name> in apps/web)
apps/site         the public website: landing page, docs (Markdown in src/docs/content) and legal pages
packages/scene    shared three.js scene: browser viewport and headless agent renders
packages/schemas  Zod schemas and shared types
packages/ui       design system shared by the website and the app: theme and components
packages/emails   the account emails, as React Email templates
worker/           Python geometry worker + `infill` helper library
examples/         example projects (npm run examples loads them)
deploy/           the production image, compose file, deploy and backup scripts
docs/             concept brief, architecture, hosting
```

## Development

The same server runs on your machine for development, or to host Infill yourself. Requirements: Node 22+, [uv](https://docs.astral.sh/uv/) (Python is fetched automatically), and Google Chrome for the agent's renders (or set `INFILL_CHROME`).

```bash
npm install
npm run dev
```

Open http://localhost:7777 and connect your agent to it:

```bash
claude mcp add --transport http infill-dev http://localhost:7777/mcp
```

The first start downloads the Python geometry stack (build123d + OpenCASCADE, about 100 MB), so the first build can take a minute. `npm run examples` loads four example projects.

Running locally differs from infill.build in a few defaults, all set by the variables below:

- **Nobody signs in** unless `INFILL_SIGN_IN=1`: a built-in user owns everything.
- **Workers run in macOS's sandbox** (`sandbox-exec`) on a Mac; elsewhere pick `docker` or `e2b` with `INFILL_SANDBOX`. A server with a public URL refuses to run them unsandboxed.
- **Data** lives in `~/Library/Application Support/Infill` on macOS, `~/.local/share/infill` elsewhere (override with `INFILL_HOME`).
- **3MF exports** take Bambu Studio's presets from its installed copy (or `INFILL_BAMBU_PROFILES`); the production image carries a pinned release's.
- `/` opens your projects; `INFILL_SITE=1` shows the public site there instead.

```bash
npm run build        # builds the web app, for npm start (the server without reload)
npm run typecheck
npm run lint         # oxlint, with the React Compiler, hooks and TanStack rules for the web app
npm run smoke        # drives a running server through MCP and the browser API (add --images <dir> to keep renders)
npm run ui-smoke     # drives the web app in headless Chrome (pass the server URL, e.g. http://localhost:7777)
npm run owners       # two signed-in users who can't see each other's projects, and MCP sign-in over OAuth
npm run check-docs   # runs every code example in the docs tool through the worker
npm run isolation    # checks the worker sandboxes (network, files, programs, memory, time) and times them
npm run worker:image # builds the worker's container image, for INFILL_SANDBOX=docker (needs Docker)
npm run sandbox:template # builds the E2B template, for INFILL_SANDBOX=e2b (needs E2B_API_KEY)
```

The server takes its settings from environment variables. `npm run dev` and `npm start` also read a `.env` file at the repository root (gitignored; copy `.env.example`), so OAuth secrets needn't be typed into commands. Variables set in the shell win over the file, an empty value (`KEY=`) counts as unset, and the dev server restarts when the file changes. Tests and scripts don't read it. Production's settings are in [deploy/README.md](deploy/README.md).

| Variable                                             | Default                                                 | Purpose                                                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `INFILL_PORT`                                        | `7777`                                                  | Server port                                                                                                                                    |
| `INFILL_PUBLIC_URL`                                  | `http://localhost:<port>`                               | Where people and agents reach the server (links, the MCP URL, exports); not localhost means hosted                                             |
| `INFILL_SIGN_IN`                                     | unset                                                   | `1` requires sign-in (otherwise a built-in user owns everything)                                                                               |
| `INFILL_EMAIL_SIGN_IN`                               | on                                                      | `0` turns off email and password, sign-up included, leaving the GitHub and Google sign-in. The server won't start with no way to sign in       |
| `INFILL_SITE`                                        | unset                                                   | `1` shows the public site at `/` (otherwise `/` opens the projects)                                                                            |
| `INFILL_UMAMI_SCRIPT_URL`, `INFILL_UMAMI_WEBSITE_ID` | unset                                                   | Both set: the public site counts visits with Umami. Otherwise it loads nothing                                                                 |
| `INFILL_UMAMI_SCRIPT_INTEGRITY`                      | unset                                                   | The script's `sha384-` hash, so browsers refuse it if it changes ([deploy/README.md](deploy/README.md))                                        |
| `INFILL_GITHUB_CLIENT_ID`, `_SECRET`                 | unset                                                   | A GitHub OAuth app: offers "Continue with GitHub" (callback `<public URL>/api/auth/callback/github`)                                           |
| `INFILL_GOOGLE_CLIENT_ID`, `_SECRET`                 | unset                                                   | The same for Google (callback `<public URL>/api/auth/callback/google`)                                                                         |
| `RESEND_API_KEY`                                     | unset                                                   | Sends the account emails (confirmation, password reset, welcome) through Resend. Unset, a local server writes them to `outbox/`                |
| `INFILL_EMAIL_FROM`                                  | `Infill <hello@mail.infill.build>`                      | Who the account emails are from: an address on a domain verified in Resend                                                                     |
| `INFILL_EMAIL_REPLY_TO`                              | unset                                                   | Where replies to the account emails go: an inbox someone reads, since the sending domain receives nothing                                      |
| `BETTER_AUTH_SECRET`                                 | generated into the data folder                          | Signs sessions and OAuth requests; set it when the data folder isn't kept                                                                      |
| `INFILL_ALLOWED_HOSTS`                               | none                                                    | More host names the server answers to (comma-separated), besides the public URL's and localhost                                                |
| `INFILL_HOME`                                        | `~/Library/Application Support/Infill` (macOS)          | Data folder (database, exports)                                                                                                                |
| `INFILL_BAMBU_PROFILES`                              | installed Bambu Studio's (the worker image has its own) | `BBL` system profiles folder the 3MF export takes its presets from                                                                             |
| `INFILL_BUILD_TIMEOUT_MS`                            | `120000`                                                | Build timeout before the worker is restarted                                                                                                   |
| `INFILL_SANDBOX`                                     | `macos` on a Mac, else `off`                            | Where workers run: `macos`, `docker`, `off` or `e2b`. A public URL refuses `off`                                                               |
| `INFILL_WORKER_MEMORY_MB`                            | `2048`                                                  | Memory a worker may use before its job is stopped                                                                                              |
| `INFILL_WORKER_IMAGE`                                | `infill-worker:dev`                                     | Container image for `INFILL_SANDBOX=docker`                                                                                                    |
| `INFILL_WORKER_CPUS`                                 | `1`                                                     | CPUs per worker container                                                                                                                      |
| `INFILL_WORKER_RUNTIME`                              | Docker's default                                        | Container runtime, e.g. `runsc` for gVisor                                                                                                     |
| `E2B_API_KEY`                                        | unset                                                   | For `INFILL_SANDBOX=e2b`                                                                                                                       |
| `INFILL_E2B_TEMPLATE`                                | `infill-worker`                                         | The template sandboxes start from (`npm run sandbox:template`)                                                                                 |
| `INFILL_SANDBOX_IDLE_MS`                             | `30000`                                                 | How long an E2B sandbox stays on after its last job before it pauses                                                                           |
| `INFILL_MAX_SANDBOXES`                               | `16`                                                    | How many E2B sandboxes run at once; keep it under the plan's limit. Idle ones pause early to make room, and a job waits up to 30 s for a place |
| `INFILL_LIMIT_SANDBOXES`                             | `2` hosted, else `0`                                    | Per user: how many of their projects have an E2B sandbox running at once. Their idle ones pause early for their next job. `0`: no limit        |
| `INFILL_LIMIT_BUILDS`                                | `30` hosted, else `0`                                   | Per user: builds that save a version, started in any 10 minutes (previews don't count). `0`: no limit                                          |
| `INFILL_LIMIT_PROJECTS`                              | `25` hosted, else `0`                                   | Per user: how many projects they can have. `0`: no limit                                                                                       |
| `INFILL_LIMIT_STORAGE_MB`                            | `1024` hosted, else `0`                                 | Per user: what their versions may store, in MB. Past it their projects build no new versions until they delete some. `0`: no limit             |
| `INFILL_LIMIT_REQUESTS_TO`                           | `INFILL_EMAIL_REPLY_TO`                                 | Who gets the email when someone asks for higher limits on their account page. Unset (and no reply address), nobody is offered to ask           |
| `INFILL_WORKER_DIR`                                  | `worker/` in the repository                             | The worker `npm run sandbox:template` builds from                                                                                              |
| `INFILL_CHROME`                                      | installed Google Chrome                                 | Chrome/Chromium binary for agent renders                                                                                                       |
| `INFILL_DEBUG_WORKER`                                | unset                                                   | Print worker stderr                                                                                                                            |
| `INFILL_WEB_DIST`                                    | `apps/web/dist`                                         | Built web app to serve (e.g. a test build next to a running server)                                                                            |

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, what to run before a pull request, and how the CLA works. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

Infill is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). If you run a modified version as a service, you have to offer its source code to the people who use it.

The helper library that model scripts import ([`worker/src/infill`](worker/src/infill)) is under the [MIT license](worker/src/infill/LICENSE), so the models you write with it are yours to license however you like.

Outside contributions need a signed [Contributor License Agreement](CLA.md). A bot asks you on your first pull request, and you sign by replying with one sentence. You keep the copyright to your work, and whatever we distribute of it stays available as open source.

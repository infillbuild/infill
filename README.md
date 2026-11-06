# Infill

[infill.build](https://infill.build) · An agent-driven CAD workbench for 3D printing. You describe what you want; an AI agent writes the model as a [build123d](https://github.com/gumyr/build123d) script through MCP tools; you watch every build live in the browser and send the result to your slicer.

**Status:**

- **M0** (agent build123d spike): done
- **M1** (walking skeleton): done
- **M2** (agent feedback quality: renders, `query`, overhang and thin-wall checks, docs, printer profiles): done
- **M3** (human side: copy links, parameter sliders, code editing, measure and section in the viewport): done
- **Next:** M4 (imports, requirements, visual polish)
- **Hosted:** Infill runs locally today and is headed to be a hosted, multi-user app. Where the code stands and the five steps to get there: [docs/hosting.md](docs/hosting.md)

See [docs/concept-brief.md](docs/concept-brief.md) and [docs/architecture.md](docs/architecture.md). The model API (parts, instances, joints, plates) is specified in [docs/design-parts-assemblies-plates.md](docs/design-parts-assemblies-plates.md).

## Quick start

Requirements: Node 22+, [uv](https://docs.astral.sh/uv/) (Python is fetched automatically), Google Chrome for the agent's renders (or set `INFILL_CHROME`), macOS for "Open in Bambu Studio".

```bash
npm install
npm run build
npm start
```

Open http://localhost:7777. The first start downloads the Python geometry stack (build123d + OpenCASCADE, about 100 MB), so the first build can take a minute.

Connect Claude Code (or any MCP client):

```bash
claude mcp add --transport http infill http://localhost:7777/mcp
```

Then ask it something like _"Design a wall bracket for a 32 mm pipe with two M3 screws."_

To load the three M0 test parts as example projects:

```bash
npm run examples
```

## How it works

```
Claude Code ──MCP──▶ Fastify server (TypeScript) ──JSON lines──▶ Python worker (build123d)
                         │ projects, files, versions (SQLite)
Browser ◀──WebSocket─────┘ live events, meshes
```

- **The agent only edits through MCP tools:**
    - `view`, `str_replace`, `insert`, `create`, `undo_edit`: text-editor semantics on project files
    - `build(summary)`: runs `model.py` in the worker, saves a version if it succeeds, updates the browser, and returns:
        - errors with line numbers
        - a headline: `OK`, `OK with N warnings` or `PROBLEMS` (overlaps, parts that don't fit, several solids in a part, blocked hinges)
        - each part checked in its print orientation: size as printed, fits build volume ✓/✗, overhang area and `supports: none / optional / needed`, thinnest wall; locations in model coordinates
        - instances (position, rotation, occupied space), a verdict per joint, and what goes on each plate
        - a 4-view render of the assembly (perspective iso plus orthographic front, top and right, with dimensions), plus plate 1 when it looks different
    - `render`: the assembly or a plate (`layout="plates"`, `plate=n`), section cuts, overhang overlay, face highlights, part labels, single views
    - `query(code)`: Python against the build: `parts` (as modeled), `instances` (placed), `printed` (in print orientation), `assembly`, and the model's own helper functions
    - `docs(topic)`: the model API, print orientation, joints, build123d cheat sheet, printing rules, silent pitfalls. Every example in it is executed by `npm run check-docs`.
    - `get_printer_profile(project)`: the printer and material the project builds for, with fit clearances. Each project has its own, picked in the browser; without a project, the default that new projects start with
    - `resolve_link(url)`: what a link you pasted points at (see below)
    - `create_project`, `get_project`, `list_projects`, `list_versions`, `revert`, `export` (3MF/STL per plate, STEP of the assembly; the 3MF is a Bambu Studio project with printer, process and filament preselected; returns a download link that lasts a day), `open_in_slicer` (per plate: a link that opens it in Bambu Studio)
    - Every tool takes the project as an argument; the server keeps no state per connection.
    - Every result about a project starts with `since_last` when you changed something there since the agent's previous call on it: slider changes, code edits, reverts.
- **You point, the agent acts.** Click faces, edges or vertices in the viewport (shift-click for more) and press ⌘L, or right-click → Copy link. Paste the text into the chat with your instruction, e.g. _"make this 2 mm thicker"_:

    ```
    Bracket · top face (planar, +Z, 59 × 38.87 mm) http://localhost:7777/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f
    ```

    The agent calls `resolve_link` and gets the entities described (type, size, normal or axis, a selector for its code), found again in the latest version if the model changed, and a render from your view with them highlighted. The agent never sees what you select otherwise.

- **Projects, then the editor.** The projects page shows every project as a card with a render of its latest version and its print status. Opening a project is always your choice: the browser never follows the agent; the agent gives you the viewer link. In the editor the left panel holds the project and the model tree, the right panel Share, the inspector (Inspect | History) and Export, and the tools float over the model (V select, M measure, S section, O overhangs, ⌘E code, ⌘\ hide the panels).
- **Model or Print.** The switch at the top left of the stage toggles between the assembled object and its print plates (every copy in its print orientation, with a plate picker when there are several). Switching is view-only: no build, no version. Export and "Open in Bambu Studio" take the plate on screen.
- **You can tweak directly.** Parameters in the inspector preview while you drag and, on release, rewrite the `param()` default in the code and save a version. The code panel (⌘E, in place of the model tree) is an editor (⌘S saves and builds). While the agent has unbuilt edits, both are read-only until it builds or you take over. Measure (M) snaps to vertices and hole centers; Section (S) cuts the model along X, Y or Z. The History tab shows the version on screen; any version there can be viewed and restored.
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
    - `infill.clearance("sliding")` (also `press`, `snug`, `loose`) returns the per-side gap for the project's printer and material.

- **Agent code only runs in the Python worker.** The server holds all state. The worker isn't sandboxed: model scripts run with your user's rights, like any script you run yourself.
- **The agent sees what you see.** Its renders come from the same three.js scene package as the browser viewport, run in headless Chrome.
- **Data** lives in `~/Library/Application Support/Infill` (override with `INFILL_HOME`).
- **Users.** Every project has an owner. Locally a built-in user owns everything and nobody signs in. `INFILL_SIGN_IN=1` requires sign-in, through [Better Auth](https://better-auth.com): people sign in on `/sign-in` with email and password, or with GitHub or Google where those are configured, and MCP clients sign in as a person over OAuth (Claude Code opens the browser for it the first time).

## Repository layout

```
apps/server       Fastify server: MCP endpoint, REST API, WebSocket events, SQLite store, worker manager
apps/web          TanStack Start app: React, TanStack Router + Query, Tailwind, shadcn/ui on Radix (add components with npx shadcn add <name> in apps/web)
packages/scene    shared three.js scene: browser viewport and headless agent renders
packages/schemas  Zod schemas and shared types
worker/           Python geometry worker + `infill` helper library
examples/         example projects (npm run examples loads them)
docs/             concept brief and architecture
```

## Development

```bash
npm run dev          # server on :7777 with reload, web app served from source by Vite with HMR (no build needed)
npm run typecheck
npm run lint         # oxlint, with the React Compiler, hooks and TanStack rules for the web app
npm run smoke        # drives a running server through MCP and the browser API (add --images <dir> to keep renders)
npm run ui-smoke     # drives the web app in headless Chrome (pass the server URL, e.g. http://localhost:7777)
npm run check-docs   # runs every code example in the docs tool through the worker
npm run isolation    # checks the worker sandboxes (network, files, programs, memory, time) and times them
npm run worker:image # builds the worker's container image, for INFILL_SANDBOX=docker (needs Docker)
npm run sandbox:template # builds the E2B template, for INFILL_SANDBOX=e2b (needs E2B_API_KEY)
```

The server takes its settings from environment variables. `npm run dev` and `npm start` also read a `.env` file at the repository root (gitignored; copy `.env.example`), so OAuth secrets needn't be typed into commands. Variables set in the shell win over the file, an empty value (`KEY=`) counts as unset, and the dev server restarts when the file changes. Tests and scripts don't read it.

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
| `BETTER_AUTH_SECRET`                                 | generated into the data folder                          | Signs sessions and OAuth requests; set it when the data folder isn't kept                                                                      |
| `INFILL_ALLOWED_HOSTS`                               | none                                                    | More host names the server answers to (comma-separated), besides the public URL's and localhost                                                |
| `INFILL_HOME`                                        | `~/Library/Application Support/Infill`                  | Data folder (database, exports)                                                                                                                |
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
| `INFILL_WORKER_DIR`                                  | `worker/` in the repository                             | The worker `npm run sandbox:template` builds from                                                                                              |
| `INFILL_CHROME`                                      | installed Google Chrome                                 | Chrome/Chromium binary for agent renders                                                                                                       |
| `INFILL_DEBUG_WORKER`                                | unset                                                   | Print worker stderr                                                                                                                            |
| `INFILL_WEB_DIST`                                    | `apps/web/dist`                                         | Built web app to serve (e.g. a test build next to a running server)                                                                            |

## License

Infill is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). If you run a modified version as a service, you have to offer its source code to the people who use it.

The helper library that model scripts import ([`worker/src/infill`](worker/src/infill)) is under the [MIT license](worker/src/infill/LICENSE), so the models you write with it are yours to license however you like.

Outside contributions need a signed [Contributor License Agreement](CLA.md). A bot asks you on your first pull request, and you sign by replying with one sentence. You keep the copyright to your work, and whatever we distribute of it stays available as open source.

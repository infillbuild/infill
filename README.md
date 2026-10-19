# Partsmith

An agent-driven CAD workbench for 3D printing. You describe what you want; an AI agent writes the model as a [build123d](https://github.com/gumyr/build123d) script through MCP tools; you watch every build live in the browser and send the result to your slicer.

**Status:**
- **M0** (agent build123d spike): done, see [spike/m0/FINDINGS.md](spike/m0/FINDINGS.md)
- **M1** (walking skeleton): done
- **M2** (agent feedback quality: renders, `query`, overhang and thin-wall checks, docs, printer profiles): done
- **M3** (human side: copy links, parameter sliders, code editing, measure and section in the viewport): done
- **Next:** M4 (imports, requirements, visual polish)

See [docs/concept-brief.md](docs/concept-brief.md) and [docs/architecture.md](docs/architecture.md). The next model API (parts, instances, joints, plates) is specified in [docs/design-parts-assemblies-plates.md](docs/design-parts-assemblies-plates.md), based on the experiment in [spike/syntax](spike/syntax/README.md).

## Quick start

Requirements: Node 22+, [uv](https://docs.astral.sh/uv/) (Python is fetched automatically), Google Chrome for the agent's renders (or set `PARTSMITH_CHROME`), macOS for "Open in Bambu Studio".

```bash
npm install
npm run build
npm start
```

Open http://localhost:7777. The first start downloads the Python geometry stack (build123d + OpenCASCADE, about 100 MB), so the first build can take a minute.

Connect Claude Code (or any MCP client):

```bash
claude mcp add --transport http partsmith http://localhost:7777/mcp
```

Then ask it something like *"Design a wall bracket for a 32 mm pipe with two M3 screws."*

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
    - part sizes, volumes and solid counts
    - printability warnings (overhangs, thin walls, plate fit)
    - a 4-view render: perspective iso plus orthographic front, top and right, with dimensions
  - `render`: section cuts, overhang overlay, face highlights, part labels, single views
  - `query(code)`: Python against the built parts (measure, `interference`, `distance`, find face ids)
  - `docs(topic)`: build123d cheat sheet, printing rules, silent pitfalls. Every example in it is executed by `npm run check-docs`.
  - `get_printer_profile`: the printer and material picked in the browser, with fit clearances
  - `resolve_link(url)`: what a link you pasted points at (see below)
  - `create_project`, `open_project`, `list_projects`, `list_versions`, `revert`, `export` (3MF/STL/STEP), `open_in_slicer`
  - Every result starts with `since_last` when you changed something since the agent's previous call: slider changes, code edits, reverts.
- **You point, the agent acts.** Click faces, edges or vertices in the viewport (shift-click for more) and press ⌘L, or right-click → Copy link. Paste the text into the chat with your instruction, e.g. *"make this 2 mm thicker"*:

  ```
  Bracket · top face (planar, +Z, 59 × 38.87 mm) http://localhost:7777/l/k3f9x2
  ```

  The agent calls `resolve_link` and gets the entities described (type, size, normal or axis, a selector for its code), found again in the latest version if the model changed, and a render from your view with them highlighted. The agent never sees what you select otherwise.
- **You can tweak directly.** Sliders preview while you drag and, on release, rewrite the `param()` default in the code and save a version. The Code tab is an editor (⌘S saves and builds). While the agent has unbuilt edits, both are read-only until it builds or you take over. Measure (M) snaps to vertices and hole centers; Section cuts the model along X, Y or Z. Older versions can be restored from History.
- **Deleting is yours alone.** Hover a project in the sidebar and click the trash icon; a confirmation lists what goes (all versions, code, links). Exported files stay. Agents have no delete tool, and an agent that still has a deleted project open gets a clear error.
- **Model scripts are plain build123d** plus two helpers from the `partsmith` library:

  ```python
  from build123d import *
  from partsmith import param, part

  wall = param("wall", 2.4, unit="mm", min=1.2, max=6)
  on_plate = (Align.CENTER, Align.CENTER, Align.MIN)
  tray = Box(40, 30, 10, align=on_plate) - Pos(0, 0, wall) * Box(40 - 2 * wall, 30 - 2 * wall, 10, align=on_plate)
  part(tray, name="Tray", color="#4C8BF5")
  ```

  `clearance("sliding")` (also `press`, `snug`, `loose`) returns the per-side gap for the printer and material picked in the browser.

- **Agent code only runs in the Python worker.** The server holds all state.
- **The agent sees what you see.** Its renders come from the same three.js scene package as the browser viewport, run in headless Chrome.
- **Data** lives in `~/Library/Application Support/Partsmith` (override with `PARTSMITH_HOME`).

## Repository layout

```
apps/server       Fastify server: MCP endpoint, REST API, WebSocket events, SQLite store, worker manager
apps/web          React + Tailwind UI (shadcn-style components)
packages/scene    shared three.js scene: browser viewport and headless agent renders
packages/schemas  Zod schemas and shared types
worker/           Python geometry worker + `partsmith` helper library
spike/m0          M0 spike: test parts, render harness, findings
docs/             concept brief and architecture
```

## Development

```bash
npm run dev          # server with reload on :7777 + Vite on :5173 (proxies to the server)
npm run typecheck
npm run smoke        # drives a running server through MCP and the browser API (add --images <dir> to keep renders)
npm run check-docs   # runs every code example in the docs tool through the worker
```

| Variable | Default | Purpose |
|---|---|---|
| `PARTSMITH_PORT` | `7777` | Server port |
| `PARTSMITH_HOME` | `~/Library/Application Support/Partsmith` | Data folder (database, exports) |
| `PARTSMITH_SLICER` | `BambuStudio` | App opened by "Open in slicer" (e.g. `OrcaSlicer`) |
| `PARTSMITH_BUILD_TIMEOUT_MS` | `120000` | Build timeout before the worker is restarted |
| `PARTSMITH_CHROME` | installed Google Chrome | Chrome/Chromium binary for agent renders |
| `PARTSMITH_DEBUG_WORKER` | unset | Print worker stderr |
| `PARTSMITH_WEB_DIST` | `apps/web/dist` | Built web app to serve (e.g. a test build next to a running server) |

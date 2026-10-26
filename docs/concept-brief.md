# Agent-Driven CAD Workbench for 3D Printing: Concept Brief (v0.2)

A browser-based environment where a human and an AI agent design 3D-printable models together. The agent makes geometry changes; the human directs, points, reviews, and can drop into the code. It runs locally today and is headed to be a hosted, multi-user app: accounts, then sharing and a community of models with public pages ([hosting.md](hosting.md)).

## Core architecture principle

**Every project is a workspace held by the server, and every client edits it through the same tool API.** No client edits files on disk.

- **Workspace contents:**
    - the model script
    - parameters
    - requirements spec
    - feature metadata
    - reference files
    - version history (snapshots in the app's own store)
- **Clients** (all use the same write path):

    | Client                                    | Edits via                                                                    |
    | ----------------------------------------- | ---------------------------------------------------------------------------- |
    | Claude Code / Cursor / any external agent | MCP tools                                                                    |
    | Built-in agent (later)                    | The same tools: Anthropic's text editor tool schema, backed by the workspace |
    | Human in the browser                      | In-app code editor and parameter controls → workspace API                    |

- **Edit tools follow Anthropic's text editor semantics** (view / str_replace / create / insert / undo), so models edit as fluently as with native tools. There's no file on disk, so external agents can't bypass the tools.
- **Local mode is the hosted server running single-user on localhost:** one codebase, with auth and multi-tenancy added later.
- **Geometry runs on the server everywhere.** Locally that's a Python worker process; hosted, it's sandboxed workers. No in-browser kernel.
- **Rendering is shared.** One TypeScript three.js scene package draws the browser viewport and, in headless Chromium, the agent's renders, so both see the same thing. Python only computes geometry.

## Decided

### Vision and scope

- **Use cases:** functional parts, enclosures and boxes, replacement parts, assemblies and mechanisms, decorative objects, architectural sculptures (bridges, buildings).
- **Audience:** possible commercial product later.
- **First version:** a solid, usable tool built over a few weeks of evenings.

### Agent

- **MCP first; built-in agent later.** Both use the same tool API.
- **Autonomy:** the agent iterates freely (edit → build → inspect → fix) before presenting.
- **Self-verification:** visual renders, numeric checks (dimensions, volume, interference, valid solid), printability checks.
- **Ambiguity:** ask only about what can't be guessed safely; assume the rest and state the assumptions.
- **Memory:** none across projects in v1.

### Geometry

- **Kernel:** real B-rep (OpenCASCADE), running on the server.
- **Organic forms:** B-rep in v1; design so a mesh/SDF engine can be added later.
- **Human edits:** agent-first; the code is visible and editable in the browser.

### Interaction

- **Pointing (all four, handed to the agent as links):**
    - click faces, edges and vertices
    - draw or annotate on the view
    - measure tool
    - region select
- **Links, not implicit selection:**
    - Clicking only selects things on screen.
    - To point the agent at something, you copy a link (⌘L) and paste it into the chat; the agent resolves it with a tool. Figma's remote MCP server works the same way.
    - Neither follows the other: the agent never acts on what's selected, and the browser never switches project for the agent. What's on screen is the user's.
    - The built-in agent (later) adds selections to the message as chips automatically.
- **Link storage:** geometry in a link is stored as descriptions, not raw IDs, because IDs change when the model rebuilds.
- **Human changes are reported to the agent:** direct changes (slider, code edit) go into the agent's next context. The agent never silently overwrites them.

### Printing

- **Target:** Bambu Lab first.
- **Output:** export 3MF and open it in the slicer with one click (locally); "Open in Bambu Studio" deep link or download (hosted).

### Workflow and UI

- **Versioning:** every change is a version, with variants and visual diffs. Stored in the app's own store, not git.
- **Layout:** large 3D viewport with collapsible side panels: code, parameters, features, requirements, version timeline, printability report, agent activity.
- **Style:** modern minimal (Figma / Linear).
- **Delivery:** one command starts it on localhost; hosted later.
- **Platform:** macOS first.
- **Dependencies:** reuse open-source pieces freely.

## UX principles (especially for the hosted version)

- **Code is plumbing.** Users read four other views:
    - feature list
    - named parameters
    - requirements checklist (✓/✗)
    - dimension callouts on the model
- **Talk about the model, not the code:**
    - copied links (external agents), selection chips on messages (built-in agent)
    - clarifying questions as choice cards
    - guided caliper measurement
- **Watch the agent work:**
    - live intermediate builds
    - a step-by-step activity line
    - interruptible
    - geometry diffs (added in green, removed in red)
- **Cheap exploration:** "show me 3 options" produces variants side by side.
- **Ownership:**
    - code hidden by default, then view source, then pro-mode editing
    - export 3MF, STEP and the source
    - errors in plain language

### Accepted proposals

1. **Source of truth:** build123d script plus a metadata layer (parameters, named parts and features, requirements).
2. **Stack:**
    - **Server:** TypeScript on Node with Fastify (API, WebSocket, MCP endpoint, storage, versions).
    - **Frontend:** React + TypeScript, Tailwind CSS, shadcn/ui (or modeled on it), three.js viewport.
    - **Geometry:** Python only inside sandboxed geometry workers (build123d).
    - No Rust in v1.
3. **Imports for v1:** STEP, STL/3MF as reference only, photos as agent context. Technical drawings later.
4. **Fit features for v1:** per-material tolerance profiles for Bambu, and test coupons as an agent skill. Post-print feedback and multi-color later.

See [architecture.md](architecture.md) for the architecture sketch and MVP cut.

## Later (hosted)

The order to get there is in [hosting.md](hosting.md).

- sandboxed build workers (isolated, no network, resource limits)
- warm sessions for fast slider rebuilds
- accounts, sharing and remixing
- a community of shared models, with public pages rendered on the server so search engines index them
- cost controls (quick vs thorough mode, credits)

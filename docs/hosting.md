# Hosting Infill: Status and Path

Companion to [architecture.md](architecture.md) (§7 compares local and hosted) and [concept-brief.md](concept-brief.md).

Infill is headed to be a hosted, multi-user app: accounts first, then sharing and a community of models whose public pages are rendered on the server so search engines index them. Today it is a single-user app on localhost. Local mode stays: it is the hosted server running for one user, the same code with a single built-in user.

This document says where the code stands (assessed 2026-10-25) and the five steps to get there, in order.

## 1. Where the code stands

### Ready

- **Web app.** TanStack Start, with the workbench routes client-only (`ssr: false` on the `_workbench` layout), so public pages can be server-rendered beside them on the same origin. Every API call goes to the same origin with `credentials: "include"`, so a session cookie works as soon as there is sign-in. The WebSocket switches to `wss` over https, and server-side loaders get an absolute API URL (`INFILL_API_URL`). The `_workbench` layout is where the sign-in guard goes.
- **MCP.** MCP TypeScript SDK v2, speaking the 2026-07-28 protocol and answering 2025-era clients too. No session: a fresh server per request, every tool takes the project, and the `since_last` cursor lives in the store. Links, viewer URLs and the MCP URL come from `INFILL_PUBLIC_URL`.
- **The trust boundary.** The server never runs agent-written code; the worker gets files in, sends results out and holds no state. Hosting changes how strongly the worker is isolated, not where the boundary is.

### Not ready

- **Network access.** An `onRequest` hook in `apps/server/src/main.ts` refuses every request whose Host or Origin isn't localhost. That protects the local server against DNS rebinding, and it blocks any hosted deployment.
- **Accounts.** There are none, and nothing in the store has an owner.
    - `/api/state` and `list_projects` return every project.
    - The printer and material are one global setting (`printer` and `material` in the `state` table).
    - Each project has one `since_last` cursor, shared by every agent.
    - Every event goes to every open WebSocket.
    - Project ids are the name plus 4 hex characters, so they are easy to guess.
- **Storage.** `Store` (`apps/server/src/store.ts`) uses Node's synchronous `node:sqlite`, and `Workspace` calls it synchronously everywhere; a Postgres driver is async. File snapshots and meshes are JSON in the database. Exports go to `exports/` in the data folder, named after the project and version, so two users' files could collide. Mesh responses are cached as `public, immutable`.
- **One server process.** Edit locks and undo stacks are in-memory maps in `Workspace`, events are an in-process `EventEmitter`, and the worker caches the last build. The MCP endpoint keeps no session, but the server as a whole does, so only one instance can run. That is enough for a first launch.
- **Geometry worker.** One Python process serves the whole server, one job at a time across all projects (`apps/server/src/geometry.ts`), so one user's slow build delays everyone. Model scripts and `query` code run with `exec` (`worker/src/infill_worker/build.py`) with the server user's rights: network, files, and the export files it writes itself. The only limit is time (120 s by default); there is no memory limit.
- **Agent renders.** Headless Chrome through `playwright-core`, with a SwiftShader fallback for machines without a GPU. The fallback is untested, and hosted containers have no GPU.
- **Output.** The `export` tool returns a file path on the server, which a remote agent can't open. `open_in_slicer` and the browser's "Open in Bambu Studio" run `open -a` on the server's machine. Bambu Studio presets are read from the local Bambu Studio install (or `INFILL_BAMBU_PROFILES`).
- **Deployment.** No container image, CI or deploy configuration. The README assumes uv and Google Chrome are installed on the machine.

## 2. The path: five steps

The order puts the changes that touch the most code first, while they are still cheap, and the riskiest one early, because it decides where Infill can be hosted.

### Step 1: Give everything an owner

**Why first:** it touches the store, the workspace, every API route, every MCP tool and the events, and it gets more expensive with every feature. Done with one built-in local user, it changes nothing for local use.

**Before it:** decide how people sign in (§4). Scoping doesn't depend on it, but where users live does: a sign-in library such as Better Auth keeps its own user tables in our database, while a hosted provider keeps users on its side and we store only our settings under its user id.

- users as the sign-in choice defines them, and an owner on every project; versions, files, meshes, links and changes belong to their project
- the printer and material per user instead of global
- the `since_last` cursor per user and project
- events only to the sockets of users who may see the project
- every API route and MCP tool resolves the caller (the local user for now) and checks access to the project
- project ids that can't be guessed

**Done when:** no query or event is unscoped, and the smoke tests pass with a second user who can't see the first user's projects.

### Step 2: Make the store async

**Why now:** with one implementation and one main caller, this is a mechanical change; later it is spread through more code.

- `Store` methods return promises; `Workspace` and the routes await them, and transactions go through one helper
- meshes and exports behind a small blob interface: a local folder now, object storage hosted
- SQLite stays the local implementation

**Done when:** a Postgres store is a new file that implements the interface, not a refactor.

### Step 3: Prototype isolating the worker

**Why early:** every build and `query` runs code an agent wrote. How it is isolated decides the hosting provider and the cost of a build, and it is the part most likely to surprise.

- a pool of workers behind the `GeometryWorker` interface, so one build doesn't wait for another user's
- each worker in a sandbox: no network, no files outside its own scratch folder, CPU, memory and time limits
- files and exports travel over the protocol, not through a shared filesystem
- warm workers per active project or user, so slider previews stay fast
- options to compare: containers with gVisor, Firecracker microVMs, a hosted sandbox service

**Done when:** a script that opens a socket, reads outside its scratch folder or allocates too much memory fails with a clear error; one user's slow build doesn't delay another's; build and preview times are measured against today's.

### Step 4: Sign-in and the hosted edge

- sign-in for the browser with a session cookie, checked in the `_workbench` layout and on every API route
- remote MCP with OAuth, so Claude Code connects as the user
- the localhost-only check becomes a list of allowed hosts and origins from the configuration (still localhost for local use)
- `export` returns a download URL instead of a server path
- "Open in Bambu Studio" becomes a deep link or a download
- Bambu Studio presets shipped with the server
- mesh responses cached privately, and links that check access

**Done when:** you can sign in at a non-localhost URL, connect Claude Code over OAuth, and export or open a plate in the slicer from another machine.

### Step 5: Deploy

- one container image: Node, the uv-managed Python environment, Chromium with software rendering
- Postgres, object storage, and the worker sandboxes from step 3
- CI that runs `typecheck`, `lint`, `smoke` and `ui-smoke`
- configuration through environment variables (`INFILL_PUBLIC_URL`, `INFILL_HOST` and the rest of `apps/server/src/config.ts`)
- one app server instance at first

**Done when:** a staging deployment runs the smoke tests against itself.

## 3. After the five steps

- **Public model pages:** the community, server-rendered on the same origin, beside the client-only workbench.
- **Sharing and remixing,** the built-in agent and cost controls (see the concept brief).
- **More than one app server instance:** shared edit locks, events through a pub/sub, and no undo stack in memory.

## 4. Not decided yet

- sign-in: needed before step 1. The constraint that matters most is MCP: Claude Code signs in through OAuth, and the 2026-07-28 spec prefers client ID metadata documents over dynamic client registration. Better Auth (users in our database, self-hostable, an MCP plugin that makes our server the OAuth server) is the front runner, pending a test of Claude Code signing in through it; a hosted provider (Clerk, Auth0, WorkOS) is the alternative.
- hosting provider and sandbox technology (step 3 informs both)
- how the community and sharing work

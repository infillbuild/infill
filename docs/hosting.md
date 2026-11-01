# Hosting Infill: Status and Path

Companion to [architecture.md](architecture.md) (§7 compares local and hosted) and [concept-brief.md](concept-brief.md).

Infill is headed to be a hosted, multi-user app: accounts first, then sharing and a community of models whose public pages are rendered on the server so search engines index them. Today it runs on localhost; since step 1, every project has an owner and sign-in can be required. Local mode stays: it is the hosted server running for one user, the same code with a single built-in user.

This document says where the code stands (assessed 2026-10-25, updated as steps land) and the five steps to get there, in order.

## 1. Where the code stands

### Ready

- **Web app.** TanStack Start, with the workbench routes client-only (`ssr: false` on the `_workbench` layout), so public pages can be server-rendered beside them on the same origin. Every API call goes to the same origin with `credentials: "include"`, so a session cookie works as soon as there is sign-in. The WebSocket switches to `wss` over https, and server-side loaders get an absolute API URL (`INFILL_API_URL`). The `_workbench` layout is where the sign-in guard goes.
- **MCP.** MCP TypeScript SDK v2, speaking the 2026-07-28 protocol and answering 2025-era clients too. No session: a fresh server per request, every tool takes the project, and the `since_last` cursor lives in the store. Links, viewer URLs and the MCP URL come from `INFILL_PUBLIC_URL`.
- **The trust boundary.** The server never runs agent-written code; the worker gets files in, sends results out and holds no state. Hosting changes how strongly the worker is isolated, not where the boundary is.
- **Users and owners (step 1).** Users are Better Auth's, in the same database; every project has an owner, and every API route, MCP tool and event is scoped to who may see it. Locally a built-in user owns everything and nobody signs in; with `INFILL_SIGN_IN=1`, the browser API and WebSocket need a Better Auth session (MCP clients can't sign in until step 4).
- **Async store (step 2).** Kysely over `node:sqlite`: typed queries, one connection shared with Better Auth, Kysely's migrator. Postgres is a dialect behind the same instance.

### Not ready

- **Network access.** An `onRequest` hook (`localOnly` in `apps/server/src/plugins/guard.ts`) refuses every request whose Host or Origin isn't localhost. That protects the local server against DNS rebinding, and it blocks any hosted deployment.
- **Storage.** File snapshots and meshes are JSON in the database, and the Postgres dialect hasn't been tried. Exports go to `exports/` in the data folder, named after the project and version, so two users' files could collide.
- **One server process.** Per-project build locks and undo stacks are in-memory maps in `Workspace`, events go through an in-process bus, and the worker caches the last build. The MCP endpoint keeps no session, but the server as a whole does, so only one instance can run. That is enough for a first launch.
- **Geometry worker.** One Python process serves the whole server, one job at a time across all projects (`apps/server/src/geometry.ts`), so one user's slow build delays everyone. Model scripts and `query` code run with `exec` (`worker/src/infill_worker/build.py`) with the server user's rights: network, files, and the export files it writes itself. The only limit is time (120 s by default); there is no memory limit.
- **Agent renders.** Headless Chrome through `playwright-core`, with a SwiftShader fallback for machines without a GPU. The fallback is untested, and hosted containers have no GPU.
- **Output.** The `export` tool returns a file path on the server, which a remote agent can't open. `open_in_slicer` and the browser's "Open in Bambu Studio" run `open -a` on the server's machine. Bambu Studio presets are read from the local Bambu Studio install (or `INFILL_BAMBU_PROFILES`).
- **Deployment.** No container image, CI or deploy configuration. The README assumes uv and Google Chrome are installed on the machine.

## 2. The path: five steps

The order puts the changes that touch the most code first, while they are still cheap, and the riskiest one early, because it decides where Infill can be hosted.

### Step 1: Give everything an owner (done 2026-10-25)

**Why first:** it touches the store, the workspace, every API route, every MCP tool and the events, and it gets more expensive with every feature. Done with one built-in local user, it changes nothing for local use.

**What landed:**

- **Users are Better Auth's** `user` table, in `infill.db` (§4 has the decision). A built-in local user, `local@infill.invalid`, owns everything while sign-in is off; it has no password or account, so nobody can sign in as it.
- **Every project has an owner** (`projects.owner_id`); versions, files, meshes, links and changes belong to their project. `Workspace.resolveProject(user, ref)` is the access check, and a project that isn't the caller's gets the same "No project" answer as one that doesn't exist. Links check their project the same way.
- **The key/value `state` table is gone:** the printer and material are per user (`user_settings`), the edit lock is columns on `projects`, and the `since_last` cursor is per user and project (`agent_cursors`). The owners migration moves what existed before to the local user.
- **Events** are addressed to the users who may see them, and each WebSocket subscribes as its user.
- **Who is calling:** the local user while sign-in is off; with `INFILL_SIGN_IN=1`, the Better Auth session for the browser API and WebSocket (401 without one). `/mcp` acts for the local user and, with sign-in required, refuses every request until MCP clients can sign in (step 4).
- **Project ids** are the name plus 10 random characters; older ids keep working.
- **Mesh responses** are cached privately; the agent renderer serves its page's mesh requests itself, so they never reach the access-checked route.

**Checked by** `npm run owners`: the whole server in-process with sign-in required, a database from before owners (migrated to the local user, `state` gone), and two users who can't see each other's projects through any API route, MCP tool or event, or change each other's printer or `since_last`. Plus the smoke tests with sign-in off.

### Step 2: Make the store async (mostly done 2026-10-25)

**Why now:** with one implementation and one main caller, this is a mechanical change; later it is spread through more code.

**What landed:**

- **Kysely** (`apps/server/src/db.ts`): one instance over `node:sqlite` (Better Auth's `NodeSqliteDialect`), shared with Better Auth, so both use one connection. Our tables are typed (`Database`), and the store's SQL strings became typed queries.
- **The store and the workspace are async**; MCP tools and routes await them. Each read-then-write of a project's files runs whole through a per-project queue, separate from the build queue, so an agent's edit and a person's save can't interleave now that there are awaits in between.
- **Kysely's migrator** records migrations by name (`0001_initial`, `0002_owners`). Databases the first owners code migrated (`PRAGMA user_version` 1) are recorded as migrated without running anything again.

**Left:** meshes and exports behind a small blob interface (a local folder now, object storage hosted), and trying the Postgres dialect.

**Done when:** Postgres is a dialect behind the same instance, not a second store.

### Step 3: Prototype isolating the worker

**Why early:** every build and `query` runs code an agent wrote. How it is isolated decides the hosting provider and the cost of a build, and it is the part most likely to surprise.

- a pool of workers behind the `GeometryWorker` interface, so one build doesn't wait for another user's
- each worker in a sandbox: no network, no files outside its own scratch folder, CPU, memory and time limits
- files and exports travel over the protocol, not through a shared filesystem
- warm workers per active project or user, so slider previews stay fast
- options to compare: containers with gVisor, Firecracker microVMs, a hosted sandbox service

**Done when:** a script that opens a socket, reads outside its scratch folder or allocates too much memory fails with a clear error; one user's slow build doesn't delay another's; build and preview times are measured against today's.

### Step 4: Sign-in and the hosted edge

- sign-in for people: the methods (social or magic link rather than passwords; email and password sign-up is open while sign-in is required, for now), real sign-in and consent pages, and the guard in the `_workbench` layout. The API and WebSocket already check the session (step 1).
- remote MCP with OAuth, so Claude Code connects as the user: the setup from the sign-in test (§4) with real sign-in and consent pages, and a choice about whether to keep answering 2025-era clients
- the localhost-only check becomes a list of allowed hosts and origins from the configuration (still localhost for local use)
- `export` returns a download URL instead of a server path
- "Open in Bambu Studio" becomes a deep link or a download
- Bambu Studio presets shipped with the server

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

## 4. Decisions

**Decided:**

- **Sign-in: Better Auth** (2026-10-25, after the test below). The constraint that matters most is MCP: Claude Code signs in through OAuth, and the 2026-07-28 spec prefers client ID metadata documents (CIMD) over dynamic client registration. Better Auth keeps users in our database next to what they own, needs no outside account (so Infill stays self-hostable), and its MCP plugin makes our server the OAuth authorization server. The alternative was a hosted provider (Clerk, Auth0, WorkOS).

**Not decided yet:**

- how people sign in (social, magic link, passwords) and what the sign-in pages look like
- hosting provider and sandbox technology (step 3 informs both)
- how the community and sharing work

### Sign-in test: Better Auth and Claude Code (2026-10-25)

Better Auth 1.7.11 with `jwt()`, `mcp()` and `cimd()` (metadata profile `mcp-2026-07-28`), on the store's SQLite database through `node:sqlite`, as a spike behind a flag. Result: Claude Code 2.1.309 signed in and used the tools. Step 1 kept Better Auth as the user model and its sessions; MCP sign-in (`jwt()`, `mcp()`, `cimd()`, `requireMcpAuth`) comes back in step 4 together with real sign-in and consent pages, which the test only had as placeholders.

- **Discovery:** `/mcp` without a token answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`; the protected resource metadata names `…/api/auth` as the authorization server, whose metadata advertises CIMD and no registration endpoint. Better Auth answers these documents itself once Fastify forwards `/.well-known/oauth-*` and `/api/auth/*` to it.
- **Registration:** Claude Code identified itself by CIMD (`https://claude.ai/oauth/claude-code-client-metadata`, PKCE S256, `resource=…/mcp`). Better Auth fetched the document and stored it as a public client named "Claude Code" with loopback redirect URIs. No dynamic client registration needed.
- **Sign-in:** the authorize request redirects to our sign-in page with a signed query; posting that query along with the sign-in resumes the flow, then our consent page posts to `/oauth2/consent`. Better Auth has no UI: the two pages are ours.
- **Calls:** `claude mcp login` stored the token; `claude -p` then called `get_printer_profile` and `list_projects`. Access tokens are JWTs checked against Better Auth's JWKS (`requireMcpAuth`: signature, issuer, audience = the MCP endpoint, expiry), so they aren't stored and survive a server restart; refresh tokens are stored (`offline_access`). A made-up token gets a 401.
- **Protocol:** Claude Code spoke 2026-07-28 (`server/discover`, `subscriptions/listen`, `tools/list`, `tools/call`). We still answer 2025-era clients; Better Auth recommends `legacy: "reject"`, which would drop them.
- **Database:** Better Auth's migrations add `user`, `session`, `account`, `verification`, `jwks` and the OAuth tables to `infill.db`, next to ours. Its own reads and writes are async (Kysely), unlike our store (step 2).
- **Open after the test:** browser sign-in for the web app (sessions are already set by the same flow), social or magic-link sign-in instead of a password, and passing the user into the workspace (done in step 1).

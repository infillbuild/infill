# Hosting Infill

Companion to [architecture.md](architecture.md) (§7 compares local and hosted) and [concept-brief.md](concept-brief.md).

Infill is a hosted, multi-user app at [infill.build](https://infill.build): accounts, projects that only their owner sees, agents that sign in over OAuth, and model code in a sandbox per project. Sharing and a community of models whose public pages are rendered on the server come next. A server on your own machine is the same code, which can run for one built-in user without sign-in.

This document says where the code stands, the five steps that took it from a local app to infill.build (planned 2026-10-25, recorded as they landed), and what's left.

## 1. Where the code stands

### Ready

- **Web app.** TanStack Start, with the workbench routes client-only (`ssr: false` on the `_workbench` layout), so public pages can be server-rendered beside them on the same origin. Every API call goes to the same origin with `credentials: "include"`, so a session cookie works as soon as there is sign-in. The WebSocket switches to `wss` over https, and server-side loaders get an absolute API URL (`INFILL_API_URL`). The `_workbench` layout is where the sign-in guard goes.
- **MCP.** MCP TypeScript SDK v2, speaking the 2026-07-28 protocol and answering 2025-era clients too. No session: a fresh server per request, every tool takes the project, and the `since_last` cursor lives in the store. Links, viewer URLs and the MCP URL come from `INFILL_PUBLIC_URL`.
- **The trust boundary.** The server never runs agent-written code; the worker gets files in, sends results out and holds no state. Hosting changes how strongly the worker is isolated, not where the boundary is.
- **Users and owners (step 1).** Users are Better Auth's, in the same database; every project has an owner, and every API route, MCP tool and event is scoped to who may see it. Locally a built-in user owns everything and nobody signs in; with `INFILL_SIGN_IN=1`, people sign in on the web app and MCP clients sign in as them over OAuth (step 4).
- **Async store (step 2).** Kysely over `node:sqlite`: typed queries, one connection shared with Better Auth, Kysely's migrator. SQLite is the database for the first release; the schema and queries stay portable, so Postgres can become a dialect behind the same instance (§4).
- **Worker isolation (step 3).** A geometry worker per project, each in a sandbox (macOS's locally, an E2B sandbox hosted) with no network, no files beyond its own, and memory and time limits; exports come back over the protocol.
- **Sign-in and the edge (step 4).** People sign in on the web app (email and password, GitHub and Google where configured), and MCP clients sign in as them over OAuth. The server answers to the hosts its configuration names (the public URL's, localhost, `INFILL_ALLOWED_HOSTS`) and only same-origin or public-URL pages. Exports are links that need no session and last a day, so a remote agent or Bambu Studio can download them; "Open in Bambu Studio" opens Bambu Studio's link to such an export, the same way locally and hosted, and the worker image carries Bambu Studio's presets.

### Not ready

- **Storage.** The database is one SQLite file with file snapshots in it; meshes and exports are blobs, files in the data folder behind one interface (`blobs.ts`), and both sit on a volume that outlives deployments. Every night `deploy/backup.sh` copies the database (14 days kept) and, off the server, takes a snapshot of that copy and the meshes together into an S3-compatible bucket with restic (Cloudflare R2 for infill.build, 14 days of snapshots), so any of those nights can be restored whole and the newest is up to a day old. Exports are served by the app server; object storage with signed URLs can take them over, behind the same interface.
- **One server process.** Per-project build locks and undo stacks are in-memory maps in `Workspace`, events go through an in-process bus, and the worker caches the last build. The MCP endpoint keeps no session, but the server as a whole does, so only one instance can run. That is enough for a first launch.
- **Agent renders.** Headless Chrome through `playwright-core`. Hosted containers have no GPU; neither does CI, where Google Chrome renders the smoke test's images in software, complete (they are kept as an artifact of each run).
- **Agent renders in production.** Chromium runs in the app's container, next to the database, one render at a time. A shared render service of its own (no secrets, no network, a mesh in and a PNG out) is the next step.

## 2. The path: five steps

The order puts the changes that touch the most code first, while they are still cheap, and the riskiest one early, because it decides where Infill can be hosted.

### Step 1: Give everything an owner (done 2026-10-25)

**Why first:** it touches the store, the workspace, every API route, every MCP tool and the events, and it gets more expensive with every feature. Done with one built-in local user, it changes nothing for local use.

**What landed:**

- **Users are Better Auth's** `user` table, in `infill.db` (§4 has the decision). A built-in local user, `local@infill.invalid`, owns everything while sign-in is off; it has no password or account, so nobody can sign in as it.
- **Every project has an owner** (`projects.owner_id`); versions, files, meshes, links and changes belong to their project. `Workspace.resolveProject(user, ref)` is the access check, and a project that isn't the caller's gets the same "No project" answer as one that doesn't exist. Links check their project the same way.
- **The key/value `state` table is gone:** the printer and material are per project, with each user's default for new projects in `user_settings`, the edit lock is columns on `projects`, and the `since_last` cursor is per user and project (`agent_cursors`).
- **Events** are addressed to the users who may see them, and each WebSocket subscribes as its user.
- **Who is calling:** the local user while sign-in is off; with `INFILL_SIGN_IN=1`, the Better Auth session for the browser API and WebSocket (401 without one). `/mcp` acts for the local user, or with sign-in required for the user of the OAuth access token (step 4).
- **Ids** are UUIDv7 strings made by the server (since 2026-11-01): projects, links, changes, and Better Auth's users and sessions. Projects made before keep their name-based ids.
- **Mesh responses** are cached privately; the agent renderer serves its page's mesh requests itself, so they never reach the access-checked route.

**Checked by** `npm run owners`: the whole server in-process with sign-in required, a new database, and two users who can't see each other's projects through any API route, MCP tool or event, or change each other's printer or `since_last`. Plus the smoke tests with sign-in off.

### Step 2: Make the store async (done 2026-11-09)

**Why now:** with one implementation and one main caller, this is a mechanical change; later it is spread through more code.

**What landed:**

- **Kysely** (`apps/server/src/db.ts`): one instance over `node:sqlite` (Better Auth's `NodeSqliteDialect`), shared with Better Auth, so both use one connection. Our tables are typed (`Database`), and the store's SQL strings became typed queries.
- **The store and the workspace are async**; MCP tools and routes await them. Each read-then-write of a project's files runs whole through a per-project queue, separate from the build queue, so an agent's edit and a person's save can't interleave now that there are awaits in between.
- **Kysely's migrator** records migrations by name; `0001_initial` creates today's schema.

- **Postgres, tried and parked** (2026-11-01, [#17](https://github.com/infillbuild/infill/pull/17), branch `postgres`): `INFILL_DATABASE_URL` put the store and Better Auth on a `pg` pool through the same Kysely instance and queries, and `owners`, `smoke` and `ui-smoke` passed on Postgres 17 in CI. The first release stays on SQLite (§4), so it isn't merged; the branch is the recipe for when it's needed.

- **Meshes and exports as blobs** (2026-11-09): behind one small interface (`BlobStore`, `blobs.ts`), in a folder for now. Meshes were nearly all of the database and grow with every build, so moving them keeps the database small and quick to copy; migration `0004_mesh_blobs` moved them out. Object storage is another implementation of the interface, for later.

**Done when:** meshes and exports are behind the blob interface, and the schema and queries are portable (the rules in architecture.md, under Store).

### Step 3: Isolate the worker (done 2026-11-06)

**Why early:** every build and `query` runs code an agent wrote. How it is isolated decides the hosting provider and the cost of a build, and it is the part most likely to surprise.

**What landed:**

- **A worker per project** (since 2026-11-06; a shared pool before, but a worker keeps whatever a script left in it, so one user's script could see the next user's files), running one job at a time, behind `SandboxProvider` (`apps/server/src/provider.ts`). What follows described the pool: Every call names its project; a project goes back to the worker that last ran it while that worker is free (it keeps the last build for the export, query or describe that follows), else to any free worker, else to the shortest queue. Workers start with the server, so they are warm; one user's slow build no longer delays another's.
- **A sandbox per worker** (`apps/server/src/sandbox.ts`, `INFILL_SANDBOX`):
    - `macos`, the default on a Mac: Seatbelt through `sandbox-exec`. No network, no other programs (Python only), writes only in the worker's own scratch folder, and no file contents from the home folder, `/private/tmp` and `/private/var/folders` beyond the Python environment, the worker's source and the Bambu presets. The rest of the system (libraries, fonts) stays readable, as on any Mac. `sandbox-exec` is deprecated by Apple but works on macOS 26.
    - `docker`: a container per worker from `worker/Dockerfile` (`npm run worker:image`): `--network none`, a read-only file system with a 1 GB tmpfs as scratch, `--memory` (no swap), `--cpus 1`, `--pids-limit 64`, no capabilities, `no-new-privileges`, a non-root user. `INFILL_WORKER_RUNTIME=runsc` runs it in gVisor.
    - `off`: no sandbox, for comparison.
    - In every mode the worker gets a minimal environment (none of the server's variables, so no secrets) and its own scratch folder as `TMPDIR`.
- **Clear errors from inside the worker:** an audit hook (`worker/src/infill_worker/guard.py`), active only while model and query code run, refuses the network, starting programs, writes outside scratch and reads outside scratch and the Python environment, with a message the agent can act on ("Model scripts can't use the network …"). It is not the boundary: a script can switch it off, so the sandbox has to hold on its own, and the isolation test checks exactly that.
- **Limits:** memory per worker (`INFILL_WORKER_MEMORY_MB`, 2048): watched here every 250 ms (`ps`) and checked once more against the worker's peak after every job (so a job that went over between two checks fails too, and the worker restarts before the next), or the container's own limit; time per job (`INFILL_BUILD_TIMEOUT_MS`, 120 s), as before. Over either, the worker is stopped, the job fails saying which limit, and the worker restarts for the next job. CPU is limited only in containers.
- **Exports over the protocol:** the worker writes the file in its scratch folder and sends it back (base64); the server stores it as a blob (`exports/` then, `blobs/exports/` since 2026-11-09). The worker shares no folder with the server.
- **The agent is told** in the server instructions that scripts run in a sandbox.

**Checked by** `npm run isolation` (every sandbox available on the machine, or `--sandbox <mode>`): network, reading a file in the home and the temporary folder, listing the home folder, writing outside scratch and starting a program each fail with the guard's message, and again with the guard switched off from the script, where the sandbox blocks them (in a container, a program can still run, inside the container's limits). More than the memory limit and past the time limit stop the job, and the next build works. A quick build beside another project's 4 s build finishes in under 2 s (37 ms measured). Plus `check-docs`, `owners`, `smoke` and `ui-smoke` through the macOS sandbox, and `smoke` through containers.

**Measured** (MacBook, M-series, 18 cores; the hinged box from the smoke test; build: the worker's own time, median of 3; preview: a slider drag's round trip, median of 5; start: two workers until ready):

| Sandbox                 | Start | Build  | Preview |
| ----------------------- | ----- | ------ | ------- |
| off                     | 1.5 s | 384 ms | 175 ms  |
| macos                   | 1.7 s | 409 ms | 171 ms  |
| docker, 1 CPU (default) | 3.1 s | 714 ms | 229 ms  |
| docker, 4 CPUs          | 2.9 s | 430 ms | 126 ms  |

And on a GitHub Actions runner (x86_64, 4 vCPUs, slower per core than the Mac; one CPU per container; from CI's sandbox job):

| Runtime                 | Start  | Build   | Preview |
| ----------------------- | ------ | ------- | ------- |
| runc (Docker's default) | 9.3 s  | 1208 ms | 343 ms  |
| runsc (gVisor, systrap) | 15.7 s | 1476 ms | 419 ms  |

gVisor adds about a fifth to builds and previews and passes every isolation check; starting its containers takes longer, which the warm pool hides.

Before this step (one worker started through `uv run`, no sandbox) builds and previews took the same as `off`: the job runs the same code. The sandbox costs little once a worker runs; what costs is starting one, which the warm pool hides. Containers ran in Docker Desktop's Linux VM (arm64): with one CPU a build takes almost twice as long, since OpenCascade meshes on several threads; with four it is as fast as the Mac, and previews faster. `INFILL_WORKER_CPUS` is a sizing choice for step 5 (more CPUs per worker, or more workers).

**The options for hosting:**

- **Containers on the app's host** (the `docker` launcher, Docker's default seccomp profile). Cheap and fast, the same image everywhere, but every worker shares the host kernel, so a kernel bug is an escape.
- **Containers with gVisor** (`runsc` as the container runtime, or `runsc do` without Docker): a kernel in user space between the worker and the host, the same image and launcher (`INFILL_WORKER_RUNTIME=runsc`). Syscall- and I/O-heavy work gets slower; our workers mostly compute. Measured in CI on a Linux host (above): about a fifth slower than plain containers. It needs a Linux host where gVisor can be installed, or a platform that runs on it.
- **Firecracker microVMs:** a kernel per worker, the strongest isolation of the three; a VM boots in a fraction of a second, but each worker then pays Python and OCCT's start (about 1.5 s here) and its own memory, so they have to stay warm per active user. Needs KVM (bare metal or nested virtualization) or a platform built on it.
- **A hosted sandbox service:** someone else runs the VMs, billed per second, but every call crosses the network, and a preview's mesh is a few hundred KB to MBs, which a slider drag (about 170 ms now) would feel.

**Decision (2026-11-06):** a hosted sandbox service, E2B, after measuring it (below). Containers with gVisor were the recommendation until then; they are still the fallback, and the `docker` launcher stays.

**Measured on E2B** (2026-11-05, from a small VM in the US, 2 vCPUs and 1 GiB; the hinged box from the smoke test):

|                               |                                                               |
| ----------------------------- | ------------------------------------------------------------- |
| New sandbox, attached         | about 1.3 s                                                   |
| Its first full build          | 5 to 6 s, up to 13 s, memory still loading from the snapshot  |
| Full build after that         | about 0.85 s                                                  |
| Preview, round trip           | about 294 ms (208 ms in the worker, about 86 ms in transport) |
| Pause, then resume and attach | about 200 ms, then about 330 ms, memory and last build intact |
| Result of 0.7 / 2.2 / 11.8 MB | about 170 ms / 290 ms / 2.4 s in transport                    |

**How it works hosted** (`apps/server/src/e2b.ts`): the template (`npm run sandbox:template`) saves the worker while it runs, so a new sandbox has it ready, and the server attaches to its stdin and stdout through E2B's command API, with the same protocol as a local worker. A sandbox per project, with the internet blocked; 30 s after its last job it pauses, since the server can't see an agent waiting for its user, and the next job resumes it. It holds nothing the server doesn't have, so losing one costs one rebuild. Model code has root in its sandbox; `npm run isolation -- --sandbox e2b` checks the internet stays blocked past the guard. Scripts can look connected to a blocked address, so the test wants an answer.

**Left:**

- the `docker` fallback starts workers through a local Docker CLI; in production it would need the host's container runtime (the Docker socket, or a pod API)
- outside containers the memory watch polls, so a very fast allocation can go past the limit (by up to what it allocates in 250 ms) before it is stopped; the job still fails. Containers enforce theirs exactly
- warm workers per active user (today: per server), when there are enough users that two workers aren't enough

### Step 4: Sign-in and the hosted edge

**Landed (the edge, 2026-11-01):**

- **Hosts and origins from the configuration** (`plugins/guard.ts`): a request's Host must be the public URL's (`INFILL_PUBLIC_URL`), localhost (the agent renderer loads its page there) or one of `INFILL_ALLOWED_HOSTS`; an Origin must be the request's own or the public URL's. Locally that is still localhost only, and another local port's page is now refused too.
- **Export links** (`exports.ts`): every export is a blob, `exports/<project>/<token>/<name>`, with a link (`/api/exports/<project>/<token>/<name>`) that needs no session, since Bambu Studio and agents fetch it, and expires after a day. The `export` tool returns it; `POST /api/projects/:id/exports` makes one for the browser. Deleting a project removes its exports.
- **Slicer handoff,** one way everywhere (since 2026-11-01; before, a server on the user's Mac opened the app itself with `open -a`, a second path): the browser opens Bambu Studio's link to an export (`bambustudioopen://<url>` on macOS, `bambustudio://open?file=<url>` on Windows and Linux; the forms are from Bambu Studio's source), and `open_in_slicer` gives the agent those links for the user. Bambu Studio downloads the file and asks whether to trust a site that isn't MakerWorld.
- **Presets with the server:** the worker image carries Bambu Studio's system presets from a pinned release (v02.08.02.61, from its repository at build time), so a hosted 3MF export is a Bambu Studio project.

**Landed (sign-in, 2026-11-01):**

- **Sign-in pages** in the web app (`/sign-in`, `/consent`), in its own look: email and password (sign-up included), plus "Continue with GitHub" and "with Google" for the providers whose OAuth app is configured (`INFILL_GITHUB_CLIENT_ID` and `_SECRET`, likewise Google). The `_workbench` layout sends people without a session to `/sign-in` and back after; the projects page has an account menu with "Sign out". `/api/config` is public and says whether sign-in is required and which providers there are.
- **MCP over OAuth,** the setup from the sign-in test with real pages: Better Auth's `mcp()` plugin is the authorization server, `cimd()` lets MCP 2026-07-28 clients register by their metadata document (no open registration), and `jwt()` issues access tokens bound to `/mcp`. `/mcp` without a valid token answers 401 with the protected resource metadata; with one, the request acts for the token's user. The sign-in page names the client ("to continue to Claude Code"), and the consent page says what it may do.
- **2025-era MCP clients** are still answered: most clients still speak that protocol, and they sign in the same way.
- **Checked by** `npm run owners` (an MCP client goes through discovery, the sign-in page, consent, the code exchange with PKCE, and calls a tool as Alice) and by hand in the browser: an authorization request with Claude Code's real client ID metadata document, sign-in, consent, the token exchange and a tool call with the token.

**Left:**

- magic links (and email verification and password reset), once there is an email provider
- sign-up is open to anyone who can reach the server; invitations or an allow-list before a public launch
- the server fetches its own JWKS through the public URL to check access tokens (cached for a while); a deployment has to be able to reach itself there

**Done when:** you can sign in at a non-localhost URL, connect Claude Code over OAuth, and export or open a plate in the slicer from another machine. Sign-in and MCP over OAuth work on infill.build.

### Step 5: Deploy

infill.build runs on one VPS: the app container behind Caddy and Cloudflare, workers in E2B ([deploy/](../deploy/README.md)).

- one container image: Node and Chromium with software rendering ([deploy/](../deploy/README.md))
- SQLite and the blobs folder on a disk that outlives deployments, with backups on and off the server; the worker sandboxes from step 3
- configuration through environment variables (`INFILL_PUBLIC_URL`, `INFILL_HOST` and the rest of `apps/server/src/config.ts`)
- one app server instance at first

**Landed:** CI (`.github/workflows/ci.yml`, 2026-11-01) on every pull request and push to `main`: typecheck, lint, format and the web build; `owners`, `check-docs`, then `smoke` and `ui-smoke` against a server of its own; and the worker image's isolation test in containers. The same test in gVisor, the fallback to E2B, runs weekly, by hand and on pull requests that touch the worker or its sandbox (since 2026-11-09). A pull request runs the slower jobs only when its files can affect them. On `main`, once those pass, CI builds the app image, starts it with the real compose file and pushes it to GHCR, and `deploy/deploy.sh` pulls it on the server. A push to `main` skips a slower job that already passed on the same tree, which a squash merge onto an unmoved `main` has (an artifact named after the tree records each pass); `node_modules` comes from the Actions cache.

**Landed (production, 2026-11):** infill.build serves from that image, with the data on a Docker volume, a consistent copy of the database every night (`VACUUM INTO`, checked, kept 14 days), with the meshes snapshotted off the server to Cloudflare R2 (since 2026-11-09, as restic snapshots), Google sign-in only, and the E2B template built from the same commit. `deploy/README.md` has setup, deploys, rollbacks and restores.

**Done when:** a deployment runs the smoke tests against itself.

## 3. What's left

- **Public model pages:** the community, server-rendered on the same origin, beside the client-only workbench.
- **Sharing and remixing,** the built-in agent and cost controls (see the concept brief).
- **More than one app server instance:** shared edit locks, events through a pub/sub, no undo stack in memory, and Postgres instead of the SQLite file (§4).

## 4. Decisions

**Decided:**

- **Sign-in: Better Auth** (2026-10-25, after the test below). The constraint that matters most is MCP: Claude Code signs in through OAuth, and the 2026-07-28 spec prefers client ID metadata documents (CIMD) over dynamic client registration. Better Auth keeps users in our database next to what they own, needs no outside account (so Infill stays self-hostable), and its MCP plugin makes our server the OAuth authorization server. The alternative was a hosted provider (Clerk, Auth0, WorkOS).

- **How people sign in** (2026-11-01): email and password always, since they work without any outside service (Infill stays self-hostable), and GitHub and Google where an OAuth app is configured. Magic links wait for an email provider, which email verification and password reset need too.
- **Google only on infill.build, for now** (2026-11-06, `INFILL_EMAIL_SIGN_IN=0`): without email verification anyone could register someone else's address, and without password reset a forgotten password locks you out. Email and password come back once there's an email provider. Self-hosted copies keep them by default, since they need no outside service. Turning them back on means changing the privacy policy too.

- **Database: SQLite for the first release** (2026-11-01). The server runs as one instance anyway (edit locks, undo stacks and events are in memory), so SQLite's single writer costs nothing, and a file on the host's disk is one service less to run and secure. Postgres buys several app servers and managed backups; it was tried and works ([#17](https://github.com/infillbuild/infill/pull/17)), and is parked until one server isn't enough. Until then, **the schema and migrations stay database-agnostic** (the rules in architecture.md, under Store), so moving is a dialect switch and not a migration project. The price of SQLite: a persistent disk, continuous backups, and a short restart on each deploy.

**Not decided yet:**

- where the app server runs after its first small VM
- how the community and sharing work

### Sign-in test: Better Auth and Claude Code (2026-10-25)

Better Auth 1.7.11 with `jwt()`, `mcp()` and `cimd()` (metadata profile `mcp-2026-07-28`), on the store's SQLite database through `node:sqlite`, as a spike behind a flag. Result: Claude Code 2.1.309 signed in and used the tools. Step 1 kept Better Auth as the user model and its sessions; step 4 brought back MCP sign-in (`jwt()`, `mcp()`, `cimd()`, `requireMcpAuth`) with real sign-in and consent pages in place of the test's placeholders.

- **Discovery:** `/mcp` without a token answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`; the protected resource metadata names `…/api/auth` as the authorization server, whose metadata advertises CIMD and no registration endpoint. Better Auth answers these documents itself once Fastify forwards `/.well-known/oauth-*` and `/api/auth/*` to it.
- **Registration:** Claude Code identified itself by CIMD (`https://claude.ai/oauth/claude-code-client-metadata`, PKCE S256, `resource=…/mcp`). Better Auth fetched the document and stored it as a public client named "Claude Code" with loopback redirect URIs. No dynamic client registration needed.
- **Sign-in:** the authorize request redirects to our sign-in page with a signed query; posting that query along with the sign-in resumes the flow, then our consent page posts to `/oauth2/consent`. Better Auth has no UI: the two pages are ours.
- **Calls:** `claude mcp login` stored the token; `claude -p` then called `get_printer_profile` and `list_projects`. Access tokens are JWTs checked against Better Auth's JWKS (`requireMcpAuth`: signature, issuer, audience = the MCP endpoint, expiry), so they aren't stored and survive a server restart; refresh tokens are stored (`offline_access`). A made-up token gets a 401.
- **Protocol:** Claude Code spoke 2026-07-28 (`server/discover`, `subscriptions/listen`, `tools/list`, `tools/call`). We still answer 2025-era clients; Better Auth recommends `legacy: "reject"`, which would drop them.
- **Database:** Better Auth's migrations add `user`, `session`, `account`, `verification`, `jwks` and the OAuth tables to `infill.db`, next to ours. Its own reads and writes are async (Kysely), unlike our store (step 2).
- **Open after the test:** browser sign-in for the web app (sessions are already set by the same flow), social or magic-link sign-in instead of a password, and passing the user into the workspace (done in step 1).

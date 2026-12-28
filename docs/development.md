# Development

How to run Infill from a checkout to work on it. [CONTRIBUTING.md](../CONTRIBUTING.md) says how to get a change in, and [architecture.md](architecture.md) how the parts fit together.

## Setup

The server that runs infill.build also runs on your machine, for working on Infill. Requirements: Node 22+, [uv](https://docs.astral.sh/uv/) (Python is fetched automatically), and Google Chrome for the agent's renders (or set `INFILL_CHROME`).

```bash
npm install
npm run dev
```

Open http://localhost:7777 and connect your agent to it:

```bash
claude mcp add --transport http infill-dev http://localhost:7777/mcp
```

The first start downloads the Python geometry stack (build123d + OpenCASCADE, about 100 MB), so the first build can take a minute. `npm run examples` loads four example projects.

## How a local server differs

Running locally differs from infill.build in a few defaults, all set by the variables below:

- **Nobody signs in** unless `INFILL_SIGN_IN=1`: a built-in user owns everything.
- **Workers run in macOS's sandbox** (`sandbox-exec`) on a Mac; elsewhere pick `docker` or `e2b` with `INFILL_SANDBOX`. A server with a public URL refuses to run them unsandboxed.
- **Data** lives in `~/Library/Application Support/Infill` on macOS, `~/.local/share/infill` elsewhere (override with `INFILL_HOME`).
- **3MF exports** take Bambu Studio's presets from its installed copy (or `INFILL_BAMBU_PROFILES`); the production image carries a pinned release's.
- **Print estimates** need the slicer in the worker images, which runs on x86-64 Linux only, so a server on a Mac has none.
- `/` opens your projects; `INFILL_SITE=1` shows the public site there instead.

## Scripts

```bash
npm run build        # builds the web app, for npm start (the server without reload)
npm run typecheck
npm run lint         # oxlint, with the React Compiler, hooks and TanStack rules for the web app
npm run smoke        # drives a running server through MCP and the browser API (add --images <dir> to keep renders)
npm run ui-smoke     # drives the web app in headless Chrome (pass the server URL, e.g. http://localhost:7777)
npm run owners       # two signed-in users who can't see each other's projects, MCP sign-in over OAuth, and migrations
                     # (add -- --previous origin/main to run that version's server on the data afterwards)
npm run check-docs   # runs every code example in the docs tool through the worker
npm run isolation    # checks the worker sandboxes (network, files, programs, memory, time) and times them
npm run worker:image # builds the worker's container image, for INFILL_SANDBOX=docker (needs Docker)
npm run sandbox:template # builds the E2B template, for INFILL_SANDBOX=e2b (needs E2B_API_KEY)
```

## Settings

The server takes its settings from environment variables. `npm run dev` and `npm start` also read a `.env` file at the repository root (gitignored; copy `.env.example`), so OAuth secrets needn't be typed into commands. Variables set in the shell win over the file, an empty value (`KEY=`) counts as unset, and the dev server restarts when the file changes. Tests and scripts don't read it. Production's settings are in [deploy/README.md](../deploy/README.md).

| Variable                                             | Default                                                 | Purpose                                                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `INFILL_PORT`                                        | `7777`                                                  | Server port                                                                                                                                    |
| `INFILL_PUBLIC_URL`                                  | `http://localhost:<port>`                               | Where people and agents reach the server (links, the MCP URL, exports); not localhost means hosted                                             |
| `INFILL_SIGN_IN`                                     | unset                                                   | `1` requires sign-in (otherwise a built-in user owns everything)                                                                               |
| `INFILL_EMAIL_SIGN_IN`                               | on                                                      | `0` turns off email and password, sign-up included, leaving the GitHub and Google sign-in. The server won't start with no way to sign in       |
| `INFILL_SITE`                                        | unset                                                   | `1` shows the public site at `/` (otherwise `/` opens the projects)                                                                            |
| `INFILL_UMAMI_SCRIPT_URL`, `INFILL_UMAMI_WEBSITE_ID` | unset                                                   | Both set: the public site counts visits with Umami. Otherwise it loads nothing                                                                 |
| `INFILL_UMAMI_SCRIPT_INTEGRITY`                      | unset                                                   | The script's `sha384-` hash, so browsers refuse it if it changes ([deploy/README.md](../deploy/README.md))                                     |
| `INFILL_OPENAI_APPS_CHALLENGE`                       | unset                                                   | The token OpenAI's plugin portal asks the domain to serve at `/.well-known/openai-apps-challenge` ([deploy/README.md](../deploy/README.md))    |
| `INFILL_GITHUB_CLIENT_ID`, `_SECRET`                 | unset                                                   | A GitHub OAuth app: offers "Continue with GitHub" (callback `<public URL>/api/auth/callback/github`)                                           |
| `INFILL_GOOGLE_CLIENT_ID`, `_SECRET`                 | unset                                                   | The same for Google (callback `<public URL>/api/auth/callback/google`)                                                                         |
| `RESEND_API_KEY`                                     | unset                                                   | Sends the account emails (confirmation, password reset, welcome) through Resend. Unset, a local server writes them to `outbox/`                |
| `INFILL_EMAIL_FROM`                                  | `Infill <hello@mail.infill.build>`                      | Who the account emails are from: an address on a domain verified in Resend                                                                     |
| `INFILL_EMAIL_REPLY_TO`                              | unset                                                   | Where replies to the account emails go: an inbox someone reads, since the sending domain receives nothing                                      |
| `BETTER_AUTH_SECRET`                                 | generated into the data folder                          | Signs sessions and OAuth requests; set it when the data folder isn't kept                                                                      |
| `INFILL_ALLOWED_HOSTS`                               | none                                                    | More host names the server answers to (comma-separated), besides the public URL's and localhost                                                |
| `INFILL_HOME`                                        | `~/Library/Application Support/Infill` (macOS)          | Data folder (database, exports)                                                                                                                |
| `INFILL_BAMBU_PROFILES`                              | installed Bambu Studio's (the worker image has its own) | `BBL` system profiles folder the 3MF export takes its presets from                                                                             |
| `INFILL_SLICER`                                      | none (the worker image has its own)                     | Folder with the slicer for print estimates (`worker/get_slicer.py <folder>`, x86-64 Linux only). Without it there are no estimates             |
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
docs/             architecture and design checks
```

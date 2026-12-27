# Deploying Infill

One app container on a host with Docker, behind a reverse proxy, with geometry workers in E2B's sandboxes. `docs/architecture.md` (Local and infill.build) says why.

## Set up a server

The host runs a reverse proxy in Docker on an external network called `proxy` (Caddy here).

1. Make the folder and its settings:

    ```bash
    mkdir -p /srv/infill/backups
    ```

    `/srv/infill/.env`, readable only by its owner (`chmod 600`):

    ```
    INFILL_VERSION=none
    INFILL_PUBLIC_URL=https://your.domain
    INFILL_SIGN_IN=1
    INFILL_EMAIL_SIGN_IN=0
    INFILL_GOOGLE_CLIENT_ID=<an OAuth client of type "Web application">
    INFILL_GOOGLE_CLIENT_SECRET=<its secret>
    INFILL_SITE=1
    BETTER_AUTH_SECRET=<openssl rand -hex 32>
    E2B_API_KEY=<from the E2B dashboard>
    ```

    Keep a copy of `BETTER_AUTH_SECRET` somewhere safe: backups don't include it, and sessions and MCP keys depend on it.

2. Point the proxy at the app. With Caddy, `/srv/caddy/sites/infill.caddy`:

    ```
    your.domain {
        import common
        reverse_proxy infill:7777 {
            header_up X-Forwarded-For {client_ip}
        }
    }

    www.your.domain {
        redir https://your.domain{uri} permanent
    }
    ```

    The app has to get one client address: Better Auth ignores a chain of them, and then rate limits every visitor as one.

3. Let Docker pull the app image, which is private. Make a [classic token](https://github.com/settings/tokens/new?scopes=read:packages&description=infill-server) with only `read:packages`, and log in with it on the server:

    ```bash
    docker login ghcr.io -u <GitHub user>
    ```

4. Back up the database every night, with a systemd service and timer running `/srv/infill/backup.sh`. It keeps 14 days of copies in `/srv/infill/backups`, on this server; to keep them somewhere else too, see below.

The server fetches its own keys through its public URL to check MCP access tokens, so the container has to be able to reach it.

## Back up off the server

The copies in `/srv/infill/backups` sit on the same disk as the data, and the meshes (in the `data` volume, `blobs/meshes`) aren't in them. With `/srv/infill/offsite.env`, `backup.sh` also takes a snapshot of each night's copy of the database and the meshes together, with [restic](https://restic.net) (its image), into a bucket. The script uses Linux `flock` (util-linux) to exclude overlapping runs and cleans up abandoned pin directories on startup. It writes the local gzip archive before pinning so a missing mesh only blocks offsite backup. It verifies the snapshot before pruning and runs `restic check` afterwards. The backup pins the referenced meshes with hard links on the data volume and mounts them using Docker volume subpaths. Allow space for one additional database copy in that volume. Each snapshot restores the whole data as it was that night, so a bug that damaged meshes or the database can be rolled back; restic stores only what changed since the night before, compressed and encrypted. Snapshots stay 14 days (`restic forget --keep-within 14d --prune`): the privacy policy promises that backups hold deleted data only a short while. Any S3-compatible bucket works; with Cloudflare R2:

1. Create a bucket (R2 > Overview > Create bucket), such as `infill-backups`. Give it no lifecycle rules that delete objects: restic removes old data itself, and objects disappearing under it would break the repository.
2. Make an API token for it (R2 > Overview > Manage API tokens > Create Account API token): Object Read & Write, for that bucket only.
3. Make a long random password for the repository, and keep it in the password manager too: without it no snapshot can be read.
4. `/srv/infill/offsite.env`, readable only by its owner (`chmod 600`), with the account's S3 endpoint, the token's keys and that password:

    ```
    RESTIC_REPOSITORY=s3:https://<account id>.r2.cloudflarestorage.com/infill-backups/restic
    AWS_ACCESS_KEY_ID=<the token's access key ID>
    AWS_SECRET_ACCESS_KEY=<its secret access key>
    AWS_DEFAULT_REGION=auto
    RESTIC_PASSWORD=<the repository password>
    ```

5. Run `/srv/infill/backup.sh` once, and check that it ends with "copied off this server". The first run creates the repository.

## Count visits to the public site

Umami loads only where it's set up. Add to `.env`:

```
INFILL_UMAMI_SCRIPT_URL=https://your.umami/script.js
INFILL_UMAMI_WEBSITE_ID=<from Umami>
INFILL_UMAMI_SCRIPT_INTEGRITY=sha384-<hash>
```

The script runs on the app's origin, so its hash pins it. After upgrading Umami the script can change, and browsers then refuse it and visits stop counting, until the hash is updated:

```bash
curl -s https://your.umami/script.js | openssl dgst -sha384 -binary | openssl base64 -A
```

## See what people use

The server counts, per user and day, the worker jobs their projects ran (builds, previews, exports and so on) with the time they took, and how long E2B sandboxes ran for them, which is what E2B bills. Each version records what it stores. This prints the totals per user for the last 30 days, heaviest first, with what each user keeps now:

```bash
cd /srv/infill && docker compose exec infill node_modules/.bin/tsx apps/server/scripts/usage.ts --days 30
```

It only reads the database, so it runs beside the server. In a checkout it's `npm run usage`.

What one user may use is limited, so that nobody's use crowds out everyone else's: 25 projects, 30 builds started in any 10 minutes, 1 GB of versions and 2 sandboxes running at once. Each is a setting in `.env` (`INFILL_LIMIT_PROJECTS`, `INFILL_LIMIT_BUILDS`, `INFILL_LIMIT_STORAGE_MB`, `INFILL_LIMIT_SANDBOXES`; `0` turns one off), read when the app starts. The usage report shows how close people come.

The limits are there against abuse, so anyone with a real use for more should get it. The account page shows a user their limits and lets them ask for higher ones: that sends an email to `INFILL_EMAIL_REPLY_TO` (or `INFILL_LIMIT_REQUESTS_TO`, to send these elsewhere) with who asks, their note and what they keep, and replying to it writes to them. To lift the limits for an account, which takes effect at once:

```bash
cd /srv/infill && docker compose exec infill node_modules/.bin/tsx apps/server/scripts/limits.ts lift <email>
```

`restore <email>` puts them back, and without arguments it lists the accounts that have none. In a checkout it's `npm run limits`.

## Send the account emails

Infill emails a link to confirm each new address, links to reset a password, and a welcome once someone is in (GitHub and Google sign-ups too). It sends them through [Resend](https://resend.com):

1. Add a subdomain in Resend (Domains), such as `mail.your.domain`, and add the DNS records it lists (SPF, DKIM, and the MX for bounces) at the DNS host. Wait until Resend shows it verified. A subdomain of its own keeps these emails' sending reputation apart from the root domain's own mail and from any newsletter later.
2. Create an API key with sending access only, for that domain.
3. Add to `.env`, and run `docker compose up -d` in `/srv/infill`:

    ```
    RESEND_API_KEY=re_...
    INFILL_EMAIL_FROM=Infill <hello@mail.your.domain>
    INFILL_EMAIL_REPLY_TO=hello@your.domain
    ```

    The sending subdomain receives nothing, so replies go to `INFILL_EMAIL_REPLY_TO`, which needs an inbox. With no mail host for the domain, Cloudflare's Email Routing (the domain's Email tab) forwards that address to one elsewhere for free; its MX records sit on the root domain, apart from Resend's.

Without `RESEND_API_KEY` the server sends nothing, and won't start with email sign-in on: `INFILL_EMAIL_SIGN_IN=0` (above) keeps it off until the key is there. Turning it on means removing that line. Someone who signed up with email before needs to confirm their address on their next sign-in; the sign-in sends them the link.

## List the server in ChatGPT's directory

ChatGPT and Codex list a remote MCP server as a plugin: a ZIP with the listing, the server's address and sign-in, and the test cases OpenAI's reviewers run. Infill's is in `plugin/`, in the [Agent Plugins](https://agent-plugins.org) format with OpenAI's settings under `extensions.com.openai`; OpenAI's [submission guide](https://developers.openai.com/apps-sdk/deploy/submission) has every field, and its [error list](https://developers.openai.com/plugins/deploy/submission-errors) the values each one takes, such as the categories.

`npm run plugin:zip` writes `dist/infill-plugin.zip`, to upload at [platform.openai.com/plugins](https://platform.openai.com/plugins). When the server is first connected there, the dashboard shows a token and reads it back from `/.well-known/openai-apps-challenge` on the server's host. Add it to `.env` and restart, and leave it set:

```
INFILL_OPENAI_APPS_CHALLENGE=<the token>
```

The listing and the review cases can't be edited in the dashboard once they come from the package: change them in `plugin/plugin.json`, raise its `version`, and upload a new ZIP. Changes to the tools need no upload, since OpenAI scans the server daily. The reviewers' test account goes into the dashboard only; a ZIP that carries credentials is rejected.

## Behind Cloudflare

- Set the SSL/TLS mode to Full (strict). Flexible loops, since the proxy redirects HTTP to HTTPS.
- List Cloudflare's ranges in Caddy's `trusted_proxies`, with `client_ip_headers CF-Connecting-IP X-Forwarded-For`, so `{client_ip}` is the visitor.
- Add `INFILL_BUILD_TIMEOUT_MS=90000` to `.env`. Cloudflare gives up on a response after 125 s with its own error page, and starting the sandbox and rendering the result take some of that, so a build should time out well before.

## Deploy

CI builds an image from each commit on `main` once its checks pass. To deploy the latest commit:

```bash
deploy/deploy.sh <ssh host>
```

Add a git ref after the host for another commit. The script stops if that commit has no image yet.

It also stops, before changing anything on the server, if the deploy couldn't be rolled back: when a migration removes something the live version still uses. That happens when the merge that stopped using it and the one that removes it go out together. Deploy the first one, then the other. `--without-rollback` before the host deploys it anyway.

CI tests each merge against the one before, not against the version that is live. When several go out together, this runs the live version's code on the new version's data:

```bash
npm run owners -- --previous <live version>
```

### When Actions can't build

Build the image on the server, which slows whatever else runs there, and then deploy that commit as usual:

```bash
git archive <git ref> | ssh <ssh host> docker build -f deploy/app.Dockerfile -t ghcr.io/infillbuild/infill:$(git rev-parse --short=12 <git ref>) -
```

## Roll back

Set `INFILL_VERSION` in `/srv/infill/.env` to any version that was deployed before, which still has its worker template, and run `docker compose up -d` in `/srv/infill`. The last three versions stay on the server, and older ones download again.

This is meant to work for the version that was live before, always, except after a deploy with `--without-rollback`: `docs/architecture.md` (Store, Rolling back) has the rule and what checks it. The database keeps the newer version's migrations and everything saved since. What people saved with the newer version's features is there again after the next deploy, unless they changed the same thing meanwhile.

Going back further usually works too, but nothing tests it. Once a migration has removed something the older version still uses, it refuses to start, and the log says so (`docker compose logs infill`). Start a newer version, or restore a backup from before the removal, which loses everything saved since.

Versions up to 0a089c523239 can't start on a database with newer migrations, and need the steps below. This says whether a version can:

```bash
git grep -q required_migrations <version> -- apps/server/src/db.ts && echo "can"
```

### To a version up to 0a089c523239

It refuses any migration it doesn't know ("corrupted migrations: previously executed migration ... is missing"). As long as none of those has a `needs` in `apps/server/src/db.ts`, take them off the database's list while the older version runs. Their columns and tables stay, so nothing is lost. This works for versions from 80e4552 on, which know the migrations up to 0009; it was tested from 0a089c523239 back to f3e945d3e3ac. For anything older, or past a migration with a `needs`, deploy a fix or restore a backup.

1. Back up, set `INFILL_VERSION` in `.env` to the older version, and stop the app:

    ```bash
    /srv/infill/backup.sh
    ```

    ```bash
    cd /srv/infill && docker compose stop infill
    ```

2. Take off each migration the older version doesn't know, here `0010_print_settings`, and start it:

    ```bash
    docker run --rm -i --user 1000 -v infill_data:/data node:24-trixie-slim node - << 'EOF'
    const db = new (require("node:sqlite").DatabaseSync)("/data/infill.db", { timeout: 30000 });
    for (const name of ["0010_print_settings"]) db.prepare("DELETE FROM kysely_migration WHERE name = ?").run(name);
    EOF
    ```

    ```bash
    docker compose up -d
    ```

3. Right before deploying a newer version again, put the same ones back, in order:

    ```bash
    docker run --rm -i --user 1000 -v infill_data:/data node:24-trixie-slim node - << 'EOF'
    const db = new (require("node:sqlite").DatabaseSync)("/data/infill.db", { timeout: 30000 });
    for (const name of ["0010_print_settings"]) db.prepare("INSERT INTO kysely_migration (name, timestamp) VALUES (?, ?)").run(name, new Date().toISOString());
    EOF
    ```

    Without this the newer version runs them a second time and stops at the first ("duplicate column name: print_settings"), having changed nothing. Put them back then, and run `docker compose up -d`.

## Restore a backup

Stop the app, copy the backup into the `data` volume as `infill.db`, and start it again:

```bash
cd /srv/infill && docker compose stop infill
```

```bash
gunzip -c backups/<backup>.db.gz | docker run --rm -i --user 1000 -v infill_data:/data node:24-trixie-slim sh -c 'cat > /data/infill.db && rm -f /data/infill.db-wal /data/infill.db-shm'
```

```bash
docker compose start infill
```

To go back to a night off the server, the database and the meshes as they were then (when the volume is gone, or something damaged the meshes), use `restore.sh`, which `deploy.sh` keeps next to `backup.sh`. List the snapshots, then restore one:

```bash
/srv/infill/restore.sh snapshots
```

```bash
/srv/infill/restore.sh apply <snapshot>
```

It first restores the snapshot into a scratch volume and checks it (SQLite's integrity check, and a readable mesh for every version), asks before going on, then stages and compares the files on the destination volume before stopping the app. It switches the files by renaming them and rolls back if the switch or health check fails. Allow space for both the scratch restore and the staged copy. What it replaced stays in the `data` volume under `before-restore-<time>/`, and it prints the command that removes it. `backup.sh` runs `restore.sh check <snapshot-id>` every night before pruning, the same restore and check without touching anything live, so a backup that wouldn't restore fails that night's run (`systemctl status infill-backup`) instead of surprising anyone on the day it's needed.

A version whose mesh is missing still has its files: building it again makes a new version with a mesh.

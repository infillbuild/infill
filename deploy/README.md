# Deploying Infill

One app container on a host with Docker, behind a reverse proxy, with geometry workers in E2B's sandboxes. `docs/hosting.md` says why.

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

3. Back up the database every night, with a systemd service and timer running `/srv/infill/backup.sh`.

The server fetches its own keys through its public URL to check MCP access tokens, so the container has to be able to reach it.

## Behind Cloudflare

- Set the SSL/TLS mode to Full (strict). Flexible loops, since the proxy redirects HTTP to HTTPS.
- List Cloudflare's ranges in Caddy's `trusted_proxies`, with `client_ip_headers CF-Connecting-IP X-Forwarded-For`, so `{client_ip}` is the visitor.
- Add `INFILL_BUILD_TIMEOUT_MS=90000` to `.env`. Cloudflare gives up on a response after 100 s with its own error page, so a build should time out first.

## Deploy

From a checkout with `E2B_API_KEY` in `.env`:

```bash
deploy/deploy.sh <ssh host>
```

## Roll back

The last three versions stay on the server. Set `INFILL_VERSION` in `/srv/infill/.env` to the one you want, and run `docker compose up -d` in `/srv/infill`. The template keeps the newer worker until you rebuild it from that commit with `npm run sandbox:template`.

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

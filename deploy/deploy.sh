#!/usr/bin/env bash
# Deploys a commit to a server set up as in deploy/README.md: rebuilds the E2B template from it, builds the app image on the
# server from the commit's files, and restarts. Needs no registry, and no repository access on the server.
#   deploy/deploy.sh <ssh host> [git ref, default HEAD]
set -euo pipefail

host="${1:?usage: deploy/deploy.sh <ssh host> [git ref]}"
ref="${2:-HEAD}"
version="$(git rev-parse --short=12 "$ref^{commit}")"

echo "Building the worker template"
# From the commit's worker, not this checkout's, and under its own tag, which is the one that version of the app starts
# (compose.yml): the app and the worker always match, and nothing built elsewhere reaches this server.
worker="$(mktemp -d)"
trap 'rm -rf "$worker"' EXIT
git archive "$ref" worker | tar -x -C "$worker"
INFILL_WORKER_DIR="$worker/worker" INFILL_E2B_TEMPLATE="infill-worker:$version" npm run --silent sandbox:template

echo "Building infill:$version on $host"
# At low priority: the other services on the host keep running during the build.
git archive "$ref" | ssh "$host" "nice -n 10 docker build -q -f deploy/app.Dockerfile -t infill:$version -"

git show "$ref:deploy/compose.yml" | ssh "$host" 'cat > /srv/infill/compose.yml'
git show "$ref:deploy/backup.sh" | ssh "$host" 'cat > /srv/infill/backup.sh'

ssh "$host" bash -s -- "$version" << 'REMOTE'
set -euo pipefail
version="$1"
cd /srv/infill
sed -i "s/^INFILL_VERSION=.*/INFILL_VERSION=$version/" .env
docker compose up -d --wait --remove-orphans
# The last three versions stay, for rolling back (deploy/README.md).
docker images infill --format '{{.Tag}}' | tail -n +4 | xargs -r -I{} docker rmi "infill:{}" > /dev/null || true
docker image prune -f > /dev/null
echo "Running $version"
REMOTE

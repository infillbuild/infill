#!/usr/bin/env bash
# Deploys a commit to a server set up as in deploy/README.md: pulls the image CI built from it, builds the E2B template from
# the files in that image, and restarts. Needs only SSH from here: the E2B key is the server's, and E2B does that build.
# Stops before changing anything when the version couldn't be rolled back (check-rollback.sh); --without-rollback deploys it
# anyway.
#   deploy/deploy.sh [--without-rollback] <ssh host> [git ref, default the latest on main]
set -euo pipefail

usage="usage: deploy/deploy.sh [--without-rollback] <ssh host> [git ref]"
rollback=1
if [[ "${1:-}" == --without-rollback ]]; then
    rollback=0
    shift
fi
host="${1:?$usage}"
[[ "$host" != -* && "${2:-}" != -* ]] || {
    echo "$usage" >&2
    exit 2
}
git fetch -q origin main
ref="${2:-origin/main}"
version="$(git rev-parse --short=12 "$ref^{commit}")"
image="ghcr.io/infillbuild/infill:$version"

if ((rollback)); then
    schema=apps/server/src/db.ts
    live="$(ssh "$host" "sed -n 's/^INFILL_VERSION=//p' /srv/infill/.env")"
    # A server that has never run a version has nothing to go back to.
    if [[ "$live" != none ]]; then
        # Without a name, git would read the file staged here.
        [[ -n "$live" ]] && git cat-file -e "$live:$schema" 2> /dev/null || {
            echo "The live version '$live' isn't a commit in this checkout, so can't tell whether this deploy could be rolled back. Fetch it, or pass --without-rollback." >&2
            exit 1
        }
        "$(dirname "$0")/check-rollback.sh" <(git show "$live:$schema") <(git show "$ref:$schema") || {
            echo "Nothing was changed. To deploy it anyway: deploy/deploy.sh --without-rollback $*" >&2
            exit 1
        }
    fi
fi

echo "Pulling $image on $host"
if ! ssh "$host" "docker image inspect -f . $image > /dev/null 2>&1 || docker pull -q $image > /dev/null"; then
    echo "Couldn't pull it. Only commits on main get an image, once their checks pass (gh run list --branch main), and the server has to be logged in to ghcr.io (deploy/README.md)." >&2
    exit 1
fi

git show "$ref:deploy/compose.yml" | ssh "$host" 'cat > /srv/infill/compose.yml'
git show "$ref:deploy/backup.sh" | ssh "$host" 'cat > /srv/infill/backup.sh'
git show "$ref:deploy/restore.sh" | ssh "$host" 'cat > /srv/infill/restore.sh && chmod +x /srv/infill/restore.sh'

ssh "$host" bash -s -- "$version" << 'REMOTE'
set -euo pipefail
version="$1"
cd /srv/infill
echo "Building the worker template"
# From the worker and the recipe in this version's image, under the tag this version starts (compose.yml): the app and the
# worker always match. This script arrives on stdin, so the container mustn't read it.
INFILL_VERSION="$version" docker compose run --rm -T infill node_modules/.bin/tsx apps/server/scripts/sandbox-template.ts < /dev/null
sed -i "s/^INFILL_VERSION=.*/INFILL_VERSION=$version/" .env
docker compose up -d --wait --remove-orphans
# The last three versions stay, for rolling back (deploy/README.md).
repository=ghcr.io/infillbuild/infill
docker images "$repository" --format '{{.Tag}}' | tail -n +4 | xargs -r -I{} docker rmi "$repository:{}" > /dev/null || true
docker image prune -f > /dev/null
echo "Running $version"
REMOTE

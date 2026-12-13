#!/usr/bin/env bash
# Restores a snapshot that backup.sh took off this server (deploy/README.md), or checks that one would restore.
#   restore.sh snapshots              lists them
#   restore.sh check [snapshot]       restores one (default: the latest) into a scratch volume and checks it: the database
#                                     passes SQLite's integrity check and every version has its mesh. Touches nothing live.
#   restore.sh apply <snapshot>       checks it, then puts it in place of the live database and meshes. Stops the app
#                                     meanwhile, and keeps what it replaced in the data volume, under before-restore-<time>/.
# INFILL_OFFSITE, INFILL_VOLUME and INFILL_CONTAINER name the settings, the data volume and the app's container, for a test.
set -euo pipefail
umask 077
offsite="${INFILL_OFFSITE:-/srv/infill/offsite.env}"
volume="${INFILL_VOLUME:-infill_data}"
container="${INFILL_CONTAINER:-infill}"
restic_image=docker.io/restic/restic:0.19.1
node_image=docker.io/library/node:24-trixie-slim

usage() {
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' >&2
    exit 2
}
[[ -f "$offsite" ]] || {
    echo "no $offsite: there are no snapshots off this server" >&2
    exit 1
}

restic() {
    docker run --rm --env-file "$offsite" --hostname infill -v infill_restic_cache:/root/.cache/restic "$@"
}

# Restores a snapshot into a new volume and checks it; prints the volume's name last.
restore_and_check() {
    local snapshot="$1" scratch
    scratch="infill_restore_$(date -u +%Y%m%dT%H%M%SZ)_$$"
    docker volume create "$scratch" > /dev/null
    if ! restic -v "$scratch":/restore "$restic_image" restore "$snapshot" --target /restore >&2 ||
        ! docker run --rm -v "$scratch":/restore:ro "$node_image" node -e '
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const file = "/restore/backup/infill.db";
if (!fs.existsSync(file)) throw new Error("the snapshot has no database");
const db = new DatabaseSync(file, { readOnly: true });
const ok = db.prepare("PRAGMA integrity_check").get().integrity_check;
if (ok !== "ok") throw new Error("integrity check: " + ok);
const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
const versions = db.prepare("SELECT project_id, seq FROM versions").all();
const broken = [];
for (const v of versions) {
    const mesh = `/restore/data/blobs/meshes/${v.project_id}/${v.seq}.json`;
    try {
        JSON.parse(fs.readFileSync(mesh, "utf8"));
    } catch (err) {
        broken.push(`${v.project_id} v${v.seq}: ${err.code === "ENOENT" ? "no mesh" : "mesh unreadable"}`);
    }
}
console.error(`${count("user")} users, ${count("projects")} projects, ${versions.length} versions, ${versions.length - broken.length} meshes`);
if (broken.length) throw new Error(`${broken.length} versions without a good mesh:\n  ${broken.join("\n  ")}`);
' >&2; then
        docker volume rm "$scratch" > /dev/null
        echo "snapshot $snapshot does not restore cleanly" >&2
        return 1
    fi
    echo "$scratch"
}

case "${1:-}" in
    snapshots)
        restic "$restic_image" snapshots
        ;;
    check)
        scratch="$(restore_and_check "${2:-latest}")"
        docker volume rm "$scratch" > /dev/null
        echo "restore check passed: snapshot ${2:-latest}"
        ;;
    apply)
        snapshot="${2:-}"
        [[ -n "$snapshot" ]] || usage
        scratch="$(restore_and_check "$snapshot")"
        trap 'docker volume rm "$scratch" > /dev/null' EXIT
        if [[ "${3:-}" != "--yes" ]]; then
            read -rp "Replace the live database and meshes in $volume with snapshot $snapshot? Type restore: " answer
            [[ "$answer" == restore ]] || {
                echo "nothing changed" >&2
                exit 1
            }
        fi
        aside="before-restore-$(date -u +%Y%m%dT%H%M%SZ)-$$"
        stage="staging-$aside"
        # Stage on the target filesystem. Only renames are left once the app stops.
        volume_run() {
            docker run --rm -v "$volume":/data "$node_image" sh -euc "$1" sh "$aside" "$stage"
        }
        finish() {
            volume_run 'cd /data; rm -rf "$2"'
            docker volume rm "$scratch" > /dev/null
        }
        trap finish EXIT
        docker run --rm -v "$scratch":/restore:ro -v "$volume":/data "$node_image" sh -euc '
            mkdir "/data/$1"
            cd "/data/$1"
            cp /restore/backup/infill.db .
            cp -r /restore/data/blobs/meshes .
            diff -r /restore/data/blobs/meshes meshes
            cmp /restore/backup/infill.db infill.db
            chown -R 1000:1000 .
        ' sh "$stage"
        rollback() {
            trap - EXIT
            echo "Restore failed. Rolling back from $aside." >&2
            docker stop "$container" > /dev/null
            # Before the marker only some originals may have moved. After it
            # every live file belongs to the replacement, including new WALs.
            volume_run '
                cd /data
                if [ -e "$1/ready" ]; then
                    for f in infill.db infill.db-wal infill.db-shm blobs/meshes; do
                        [ ! -e "$f" ] || mv "$f" "$2/failed-${f##*/}"
                    done
                fi
                for f in infill.db infill.db-wal infill.db-shm blobs/meshes; do
                    [ ! -e "$1/$f" ] || mv "$1/$f" "$f"
                done
            '
            docker start "$container" > /dev/null
            finish
            exit 1
        }
        docker stop "$container" > /dev/null
        trap rollback EXIT
        volume_run '
            cd /data
            mkdir "$1" "$1/blobs"
            mkdir -p blobs
            for f in infill.db infill.db-wal infill.db-shm blobs/meshes; do
                [ ! -e "$f" ] || mv "$f" "$1/$f"
            done
            touch "$1/ready"
            mv "$2/infill.db" .
            mv "$2/meshes" blobs/
            chown 1000:1000 blobs
        '
        docker start "$container" > /dev/null
        for _ in $(seq 1 60); do
            state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container")"
            [[ "$state" == healthy || "$state" == running ]] && break
            sleep 2
        done
        [[ "$state" == healthy || "$state" == running ]] || exit 1
        trap finish EXIT
        echo "restored snapshot $snapshot; the app is $state"
        echo "what it replaced is in $volume under $aside/: remove it once all is well:"
        echo "  docker run --rm -v $volume:/data $node_image rm -rf /data/$aside"
        ;;
    *)
        usage
        ;;
esac

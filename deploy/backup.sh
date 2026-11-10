#!/usr/bin/env bash
# Copies the database to /srv/infill/backups, keeping 14 days. Old copies go only after a new one has succeeded. With
# /srv/infill/offsite.env (deploy/README.md), it then takes a snapshot of that copy and the meshes together off this
# server, with restic, keeping 14 days of them: any night's snapshot restores the whole data as it was then. Exports
# aren't backed up (they expire after a day), and neither is .env, which holds the secret that sessions and keys depend on.
set -euo pipefail
umask 077
dir=/srv/infill/backups
offsite=/srv/infill/offsite.env
name="infill-$(date -u +%Y%m%dT%H%M%SZ).db"
# The uncompressed copy is only for the snapshot: restic compresses, and finds what an earlier night already stored.
trap 'rm -f "$dir/$name"' EXIT

# VACUUM INTO gives a consistent copy while the server keeps running.
docker exec infill node -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/data/infill.db', { timeout: 30000 });
db.exec(\"VACUUM INTO '/backups/$name'\");
db.close();
const copy = new DatabaseSync('/backups/$name', { readOnly: true });
const ok = copy.prepare('PRAGMA integrity_check').get().integrity_check;
if (ok !== 'ok') throw new Error('integrity check: ' + ok);
copy.close();
"
gzip -k "$dir/$name"
find "$dir" -maxdepth 1 -name 'infill-*.db.gz' -mtime +13 -delete
echo "backup complete: $dir/$name.gz ($(du -h "$dir/$name.gz" | cut -f1))"

if [[ ! -f "$offsite" ]]; then
    echo "no $offsite: nothing copied off this server" >&2
    exit 0
fi
restic() {
    docker run --rm --env-file "$offsite" --hostname infill \
        -v infill_restic_cache:/root/.cache/restic \
        -v "$dir/$name":/backup/infill.db:ro -v infill_data:/data:ro \
        docker.io/restic/restic:0.19.1 "$@"
}
restic cat config > /dev/null 2>&1 || restic init
# After the database: a version's mesh is written before its row, so every version in that copy has its mesh by now.
docker exec infill mkdir -p /data/blobs/meshes
restic backup --host infill --tag nightly /backup/infill.db /data/blobs/meshes
# Snapshots older than 14 days go, and with them whatever only they held, such as the meshes of a project deleted
# since: the "short while" the privacy policy promises.
restic forget --host infill --keep-within 14d --prune
restic check
echo "copied off this server: a snapshot of $dir/$name and the meshes"
# Restores that snapshot into a scratch volume and checks it, so a backup that wouldn't restore shows the next morning
# and not on the day it's needed.
"$(dirname "$0")/restore.sh" check latest

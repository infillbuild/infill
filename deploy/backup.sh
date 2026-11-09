#!/usr/bin/env bash
# Copies the database to /srv/infill/backups, keeping 14 days. Old copies go only after a new one has succeeded. With
# /srv/infill/offsite.env (deploy/README.md), it then copies that backup and the meshes to a bucket off this server too.
# Exports aren't copied (they expire after a day), and neither is .env, which holds the secret that sessions and keys
# depend on.
set -euo pipefail
umask 077
dir=/srv/infill/backups
offsite=/srv/infill/offsite.env
name="infill-$(date -u +%Y%m%dT%H%M%SZ).db"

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
gzip "$dir/$name"
find "$dir" -maxdepth 1 -name 'infill-*.db*' -mtime +13 -delete
echo "backup complete: $dir/$name.gz ($(du -h "$dir/$name.gz" | cut -f1))"

if [[ ! -f "$offsite" ]]; then
    echo "no $offsite: nothing copied off this server" >&2
    exit 0
fi
bucket="$(sed -n 's/^OFFSITE_BUCKET=//p' "$offsite")"
rclone() {
    docker run --rm --env-file "$offsite" -v infill_data:/data:ro -v "$dir":/backups:ro docker.io/rclone/rclone:1.75.2 "$@"
}
rclone copyto "/backups/$name.gz" "offsite:$bucket/db/$name.gz"
# After the database: a version's mesh is written before its row, so every version in that copy has its mesh by now.
# Meshes never change. Those of deleted projects move to deleted/, which the bucket keeps 14 days, like the copies in db/.
docker exec infill mkdir -p /data/blobs/meshes
rclone sync /data/blobs/meshes "offsite:$bucket/meshes" --backup-dir "offsite:$bucket/deleted/${name%.db}"
echo "copied off this server: offsite:$bucket/db/$name.gz and the meshes"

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
# A killed run releases the lock. Only the next holder may collect abandoned pins.
exec 9>"$dir/.backup.lock"
flock -n 9 || { echo "cannot acquire the backup lock" >&2; exit 1; }
pin="pinned-$name-$$"
cleanup() {
    rm -f "$dir/$name"
    docker exec infill node -e "require('node:fs').rmSync('/data/$pin',{recursive:true,force:true})"
}
trap cleanup EXIT

# Complete the local database backup independently of mesh and offsite health.
docker exec -i infill node - "$name" <<'NODE'
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const target = "/backups/" + process.argv[2];
for (const entry of fs.readdirSync("/data", {withFileTypes:true})) {
    if (entry.isDirectory() && /^pinned-infill-\d{8}T\d{6}Z\.db-\d+$/.test(entry.name)) {
        fs.rmSync("/data/" + entry.name, {recursive:true, force:true});
    }
}
const db = new DatabaseSync("/data/infill.db", {timeout:30000});
db.exec("VACUUM INTO '" + target + "'");
db.close();
const copy = new DatabaseSync(target, {readOnly:true});
const ok = copy.prepare("PRAGMA integrity_check").get().integrity_check;
if (ok !== "ok") throw new Error("integrity check: " + ok);
copy.close();
NODE
gzip -k "$dir/$name"
find "$dir" -maxdepth 1 -name 'infill-*.db.gz' -mtime +13 -delete
echo "backup complete: $dir/$name.gz ($(du -h "$dir/$name.gz" | cut -f1))"

if [[ ! -f "$offsite" ]]; then
    echo "no $offsite: nothing copied off this server" >&2
    exit 0
fi
# Pin only the files in the snapshot. If deletion beats link(), take a fresh
# offsite copy without touching the already verified local archive.
docker exec -i infill node - "$name" "$pin" <<'NODE'
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const [, , name, pin] = process.argv;
const root = "/data/" + pin;
const target = root + "/backup/infill.db";
for (let attempt = 1; ; attempt++) {
    fs.mkdirSync(root + "/meshes", {recursive:true});
    fs.mkdirSync(root + "/backup");
    if (attempt === 1) {
        fs.copyFileSync("/backups/" + name, target);
    } else {
        const db = new DatabaseSync("/data/infill.db", {timeout:30000});
        db.exec("VACUUM INTO '" + target + "'");
        db.close();
    }
    const copy = new DatabaseSync(target, {readOnly:true});
    try {
        for (const {project_id: id, seq} of copy.prepare("SELECT project_id,seq FROM versions").iterate()) {
            fs.mkdirSync(root + "/meshes/" + id, {recursive:true});
            const key = "/" + id + "/" + seq + ".json";
            fs.linkSync("/data/blobs/meshes" + key, root + "/meshes" + key);
        }
        break;
    } catch (err) {
        if (err.code !== "ENOENT" || attempt >= 3) throw err;
    } finally {
        copy.close();
    }
    fs.rmSync(root, {recursive:true,force:true});
}
NODE
restic() {
    docker run --rm --env-file "$offsite" --hostname infill \
        -v infill_restic_cache:/root/.cache/restic \
        --mount "type=volume,src=infill_data,dst=/backup,volume-subpath=$pin/backup,readonly" \
        --mount "type=volume,src=infill_data,dst=/data/blobs/meshes,volume-subpath=$pin/meshes,readonly" \
        docker.io/restic/restic:0.19.1 "$@"
}
restic cat config > /dev/null 2>&1 || restic init
# Verify this exact snapshot (including a test restore) before pruning.
snapshot="$(restic backup --json --host infill --tag nightly /backup/infill.db /data/blobs/meshes |
    docker exec -i infill node -e '
        const lines = require("node:fs").readFileSync(0,"utf8").trim().split("\n");
        const summary = JSON.parse(lines.at(-1));
        if (!summary.snapshot_id) throw new Error("No snapshot id returned");
        console.log(summary.snapshot_id);
    ')"
"$(dirname "$0")/restore.sh" check "$snapshot"
# Snapshots older than 14 days go, and with them whatever only they held, such as the meshes of a project deleted
# since: the "short while" the privacy policy promises.
restic forget --host infill --keep-within 14d --prune
restic check
echo "copied off this server: snapshot $snapshot of the database and meshes"

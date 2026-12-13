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
# Pin exactly the immutable files referenced by the copy. If deletion wins the race
# before link(), take a fresh copy. No writer lock during the upload.
pin="pinned-$name-$$"
cleanup() {
    rm -f "$dir/$name"
    docker exec infill node -e "require('node:fs').rmSync('/data/$pin',{recursive:true,force:true})"
}
trap cleanup EXIT
off=0
[[ ! -f "$offsite" ]] || off=1
docker exec -i infill node - "$name" "$pin" "$off" <<'NODE'
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const [, , name, pin, off] = process.argv;
const db = new DatabaseSync("/data/infill.db", { timeout: 30000 });
const target = "/backups/" + name;
const root = "/data/" + pin;
for (let attempt = 1; ; attempt++) {
    db.exec("VACUUM INTO '" + target + "'");
    const copy = new DatabaseSync(target, { readOnly: true });
    try {
        if (off === "1") {
            fs.mkdirSync(root + "/meshes", {recursive:true});
            fs.mkdirSync(root + "/backup");
            fs.copyFileSync(target, root + "/backup/infill.db");
            for (const {project_id: id, seq} of copy.prepare("SELECT project_id,seq FROM versions").iterate()) {
                fs.mkdirSync(root + "/meshes/" + id, {recursive:true});
                const key = "/" + id + "/" + seq + ".json";
                fs.linkSync("/data/blobs/meshes" + key, root + "/meshes" + key);
            }
        }
        const ok = copy.prepare("PRAGMA integrity_check").get().integrity_check;
        if (ok !== "ok") throw new Error("integrity check: " + ok);
        break;
    } catch (err) {
        if (err.code !== "ENOENT" || attempt >= 3) throw err;
        fs.rmSync(root, {recursive:true,force:true});
        fs.unlinkSync(target);
    } finally {
        copy.close();
    }
}
db.close();
NODE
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
restic check
"$(dirname "$0")/restore.sh" check "$snapshot"
# Snapshots older than 14 days go, and with them whatever only they held, such as the meshes of a project deleted
# since: the "short while" the privacy policy promises.
restic forget --host infill --keep-within 14d --prune
echo "copied off this server: snapshot $snapshot of $dir/$name and the meshes"

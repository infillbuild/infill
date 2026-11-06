#!/usr/bin/env bash
# Copies the database to /srv/infill/backups, keeping 14 days. Old copies go only after a new one has succeeded. Exports
# aren't copied (they expire after a day), and neither is .env, which holds the secret that sessions and keys depend on.
set -euo pipefail
umask 077
dir=/srv/infill/backups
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

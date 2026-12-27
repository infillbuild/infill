#!/usr/bin/env bash
# Whether a deploy could be rolled back: the live version has to be able to run on the database the new one leaves behind.
# Reads both versions' migrations from their apps/server/src/db.ts and changes nothing. deploy.sh runs it first.
#   deploy/check-rollback.sh <the live version's db.ts> <the new version's db.ts>
set -euo pipefail

live="$(cat "${1:?usage: deploy/check-rollback.sh <live db.ts> <new db.ts>}")"
new="$(cat "${2:?usage: deploy/check-rollback.sh <live db.ts> <new db.ts>}")"

# One name per line. `npm run owners` checks that this finds the migrations the server has.
migrations() { sed -nE 's/^    "([0-9]{4}_[a-z0-9_]+)": .*/\1/p' <<< "$1"; }
needs() { grep -vE '^ *(//|/?\*)' <<< "$1" | sed -nE 's/.*needs: "([0-9]{4}_[a-z0-9_]+)".*/\1/p'; }
# The names in the second list that aren't in the first.
missing() { grep -vxF -f <(echo "$1") <<< "$2" | grep . || true; }

[[ -n "$(migrations "$new")" ]] || {
    echo "Found no migrations in the new version's db.ts, so can't tell whether this deploy could be rolled back." >&2
    exit 1
}

unmet="$(missing "$(migrations "$live")" "$(needs "$new")")"
if [[ -n "$unmet" ]]; then
    echo "This version removes something from the database that the live one still uses, so it couldn't be rolled back:" >&2
    echo "the live version doesn't have $(echo $unmet). Deploy a version that has it, but not the removal, first." >&2
    exit 1
fi

added="$(missing "$(migrations "$live")" "$(migrations "$new")")"
if [[ -n "$added" && "$live" != *required_migrations* ]]; then
    echo "The live version is from before versions could start on a newer database, and this one adds $(echo $added)." >&2
    echo "Rolling back would take the steps by hand in deploy/README.md. Deploy a version without a new migration first." >&2
    exit 1
fi

#!/usr/bin/env bash
# Run in a disposable container with bash and restic. No database or S3 is needed.
set -euo pipefail
source "$(dirname "$0")/../backup/backup.sh"
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
export RESTIC_REPOSITORY="$sandbox/repository" RESTIC_PASSWORD="temporary-test-only"
export RESTIC_CACHE_DIR="$sandbox/cache"
unset RESTIC_PASSWORD_FILE RESTIC_PASSWORD_COMMAND RESTIC_REPOSITORY_FILE
restic init >/dev/null

snapshot() {
  printf '%s' "$1" | restic backup --quiet --time "2025-01-01 12:$1:00" \
    --host "$2" --tag "$3" --stdin --stdin-filename "$4"
}
snapshot 10 reminder database database.dump
snapshot 20 reminder database database.dump
snapshot 30 reminder database database.dump
snapshot 40 other-host database database.dump
snapshot 45 reminder unrelated database.dump
snapshot 50 reminder database other.dump
snapshot 55 reminder-bot database bot.dump

count_snapshots() {
  restic snapshots --compact --json | grep -o '"short_id"' | wc -l
}
forget_expired --dry-run
[[ $(count_snapshots) -eq 7 ]]
forget_expired
restic prune
restic check
[[ $(count_snapshots) -eq 5 ]]
[[ $(restic dump --host reminder --tag database --path /database.dump latest /database.dump) == 30 ]]
[[ $(restic dump --host reminder-bot --tag database --path /bot.dump latest /bot.dump) == 55 ]]
echo 'Retention and recovery checks passed'

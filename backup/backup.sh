#!/usr/bin/env bash
set -euo pipefail
umask 077
export TZ=UTC

forget_expired() {
  restic forget --host reminder --tag database --path /database.dump \
    --keep-hourly 24 --keep-daily 7 --keep-weekly 4 --keep-monthly 12 "$@"
}

maintain_repository() {
  # Forget every hour, but avoid repacking the repository after each backup.
  forget_expired || return 1
  if (( stopping )); then return 0; fi
  local today
  today=$(date -u +%F) || return 1
  if [[ ! -f /tmp/last_prune || $(< /tmp/last_prune) != "$today" ]]; then
    restic prune || return 1
    printf '%s\n' "$today" > /tmp/last_prune
  fi
}

# Allow the isolated retention test to use the same policy without starting the loop.
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then
  return 0
fi

: "${RESTIC_REPOSITORY:?Missing RESTIC_REPOSITORY in backup.env}"
: "${RESTIC_PASSWORD:?Missing RESTIC_PASSWORD in backup.env}"

: "${AWS_ACCESS_KEY_ID:?Missing AWS_ACCESS_KEY_ID in backup.env}"
: "${AWS_SECRET_ACCESS_KEY:?Missing AWS_SECRET_ACCESS_KEY in backup.env}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-ru-central1}"
if [[ $RESTIC_REPOSITORY != s3:https://*/* || $RESTIC_REPOSITORY == *YOUR_BUCKET* ]]; then
  echo "Set RESTIC_REPOSITORY to the HTTPS S3 bucket path in backup.env" >&2
  exit 1
fi

# A one-off check needs its cache parent before Restic creates a temporary directory.
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/tmp/restic}"
mkdir -p -- "$RESTIC_CACHE_DIR"

case "${1:-}" in
  preview) forget_expired --dry-run ;;
  once)
    file=$(mktemp)
    trap 'rm -f "$file"' EXIT
    pg_dump -Fc -f "$file"
    pg_restore --list "$file" >/dev/null
    restic backup --host reminder --tag database --stdin --stdin-filename database.dump < "$file"
    touch /tmp/last_success
    ;;
  loop)
    # Finish foreground work before stopping. Only the idle timer is interruptible.
    stopping=0
    trap 'stopping=1' TERM INT
    while (( ! stopping )); do
      if bash "$0" once; then
        if (( stopping )); then break; fi
        if ! maintain_repository; then
          echo "Retention failed, retry after the next successful backup" >&2
        fi
        delay=3600
      else
        echo "Backup failed, retry in 5 minutes" >&2
        delay=300
      fi

      if (( stopping )); then break; fi
      sleep "$delay" &
      timer=$!
      if (( ! stopping )); then
        wait "$timer" || { (( stopping )) || exit 1; }
      fi
      if (( stopping )); then
        kill "$timer" 2>/dev/null || true
        wait "$timer" 2>/dev/null || true
      fi
    done
    ;;
  restic) shift; exec restic "$@" ;;
  *) exit 2 ;;
esac

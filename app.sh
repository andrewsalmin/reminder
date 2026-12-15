#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
db() { docker compose exec -T db "$@"; }
sql() { db psql -X -U reminder_app -d reminder -v ON_ERROR_STOP=1 "$@"; }
case "${1:-}" in
  configure)
    set -C
    if [[ -e .env ]]; then echo ".env already exists" >&2; exit 1; fi
    read -rsp 'TELEGRAM_BOT_TOKEN: ' token
    echo
    [[ "$token" =~ ^[0-9]+:[A-Za-z0-9_-]+$ ]] || { echo "Invalid token format" >&2; exit 1; }
    admin=$(openssl rand -hex 32)
    password=$(openssl rand -hex 32)
    printf 'TELEGRAM_BOT_TOKEN=%s\nPOSTGRES_PASSWORD=%s\nREMINDER_APP_PASSWORD=%s\n' "$token" "$admin" "$password" > .env
    ;;
  start) docker compose up -d --build ;;
  backup)
    target=${2:?Specify output path}
    tmp=$(mktemp -- "${target}.XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    db pg_dump -U reminder_app -Fc reminder > "$tmp"
    db pg_restore --list < "$tmp" >/dev/null
    ln -T -- "$tmp" "$target"
    ;;
  restore)
    file=${2:?Specify dump path}
    test -s "$file"
    docker compose up -d --wait db
    db pg_restore --list < "$file" >/dev/null
    if [[ $(sql -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'") != 0 ]]; then
      echo "Target is not empty. Restore cancelled." >&2
      exit 1
    fi
    db pg_restore -U reminder_app -d reminder --no-owner --no-privileges --single-transaction < "$file"
    docker compose run --rm --no-deps --build migrate
    sql -c 'SELECT count(*) AS overdue FROM reminders WHERE NOT sent AND failed_at IS NULL AND remind_at <= now()'
    ;;
  *) echo "Usage: bash app.sh configure | start | backup file.dump | restore file.dump" >&2; exit 2 ;;
esac

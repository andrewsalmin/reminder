#!/usr/bin/env bash
# Isolated installation check. No real Telegram token, network messages or S3 access.
set -euo pipefail
cd "$(dirname "$0")/.."
POSTGRES_PASSWORD=$(openssl rand -hex 32)
REMINDER_APP_PASSWORD=$(openssl rand -hex 32)
export POSTGRES_PASSWORD REMINDER_APP_PASSWORD
export TELEGRAM_BOT_TOKEN=123:offline
export COMPOSE_PROFILES=""
project="reminder-check-$(openssl rand -hex 8)"
dc() { docker compose --env-file .env.example -f compose.yaml -p "$project" "$@"; }
cleanup() { dc --profile backup down -v --remove-orphans --rmi local; }
trap cleanup EXIT
dc --profile backup build backup
backup_image="$project-backup"
if [[ $(docker image inspect --format '{{if .Config.Volumes}}yes{{else}}no{{end}}' "$backup_image") != no ]]; then
  echo "Backup image must not declare anonymous volumes" >&2
  exit 1
fi
docker run --rm --network none --init --entrypoint bash \
    -v "$PWD/tests:/tests:ro" "$backup_image" /tests/backup_shutdown.sh
dc up -d --wait db
dc run --rm --build --no-deps migrate
dc run --rm --no-deps migrate
dc exec -T db createdb -U postgres -O reminder_app testing
dc run --rm --no-deps -T -v "$PWD/tests:/tests:ro" \
    -e "TEST_DATABASE_URL=postgresql://reminder_app:$REMINDER_APP_PASSWORD@db:5432/testing" \
    migrate python -m unittest discover -s /tests -v
dc exec -T db createdb -U postgres -O reminder_app restored
dc exec -T db pg_dump -U reminder_app -Fc reminder | \
    dc exec -T db pg_restore --no-owner --no-privileges --single-transaction -U reminder_app -d restored
dc exec -T db psql -X -v ON_ERROR_STOP=1 -U reminder_app -d restored -c 'SELECT name FROM schema_migrations ORDER BY name'
trap - EXIT
cleanup
for image in "$backup_image" "$project-migrate"; do
  if docker image inspect "$image" >/dev/null 2>&1; then
    echo "Test image still present: $image" >&2
    exit 1
  fi
done
echo "Installation checks passed"

#!/usr/bin/env bash
# Run inside an isolated backup image. Never use live S3 or database credentials.
set -euo pipefail
export RESTIC_REPOSITORY=s3:https://example.invalid/test
export RESTIC_PASSWORD=test AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test

# Exercise the real loop with both the hourly timer and the error retry timer.
pg_dump() { [[ $delay_expected == 3600 ]]; }
pg_restore() { :; }
restic() { :; }
sleep() {
  printf '%s\n' "$1" > "$ready"
  exec /bin/sleep "$1"
}
export -f pg_dump pg_restore restic sleep

for delay_expected in 3600 300; do
  export delay_expected
  export ready="/tmp/ready-$delay_expected"
  bash /opt/backup.sh loop &
  worker=$!
  for ((i=0; i<100; i++)); do
    if [[ -s $ready ]]; then break; fi
    /bin/sleep 0.05
  done
  [[ -s $ready && $(< "$ready") == "$delay_expected" ]]
  kill -TERM "$worker"
  for ((i=0; i<100; i++)); do
    if ! kill -0 "$worker" 2>/dev/null; then break; fi
    /bin/sleep 0.05
  done
  if kill -0 "$worker" 2>/dev/null; then
    echo "Backup did not stop while waiting for $delay_expected seconds" >&2
    exit 1
  fi
  wait "$worker"
done
echo "Backup shutdown checks passed"

#!/bin/sh
# Dumps the production database (pg_dump custom format). Run on the Linux host.
# Environment: BACKUP_DIR (default ./backups, relative to the repo root), BACKUP_KEEP_DAYS (default 14),
# ENV_FILE (default .env.production).
set -eu
umask 077
cd "$(dirname "$0")/.."

BACKUP_DIR=${BACKUP_DIR:-./backups}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
ENV_FILE=${ENV_FILE:-.env.production}

fail() {
  echo "backup failed: $1" >&2
  exit 1
}

case $BACKUP_KEEP_DAYS in
  '' | *[!0-9]*) fail "BACKUP_KEEP_DAYS must be a whole number" ;;
esac
[ -f "$ENV_FILE" ] || fail "missing $ENV_FILE"

mkdir -p "$BACKUP_DIR"
target="$BACKUP_DIR/tms-$(date +%Y%m%d-%H%M%S).dump"
partial="$target.part"
trap 'rm -f "$partial"' EXIT
trap 'exit 1' HUP INT TERM

# The user and database names are expanded inside the container, so they are never printed here.
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" exec -T postgres \
  sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' </dev/null >"$partial" || fail "pg_dump"

[ -s "$partial" ] || fail "the dump is empty"
chmod 600 "$partial"
mv "$partial" "$target"
echo "backup written: $target"

# Old dumps are removed only after a new one was written.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tms-*.dump' -mtime +"$BACKUP_KEEP_DAYS" -exec rm -f {} +

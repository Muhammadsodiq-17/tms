#!/bin/sh
# Restores the newest dump into a throwaway database, counts rows, drops it. Prints OK or FAIL.
# The live database is never written to. Environment: BACKUP_DIR (default ./backups),
# ENV_FILE (default .env.production).
set -eu
cd "$(dirname "$0")/.."

BACKUP_DIR=${BACKUP_DIR:-./backups}
ENV_FILE=${ENV_FILE:-.env.production}
CHECK_DB=tms_restore_check
created=0

pg() {
  docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" exec -T postgres "$@"
}

finish() {
  status=$?
  trap - EXIT
  if [ "$created" = 1 ]; then
    pg sh -c 'exec dropdb -U "$POSTGRES_USER" "$1"' sh "$CHECK_DB" </dev/null || {
      echo "could not drop $CHECK_DB" >&2
      status=1
    }
  fi
  if [ "$status" -eq 0 ]; then echo OK; else echo FAIL; fi
  exit "$status"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }
latest=$(ls -1 "$BACKUP_DIR"/tms-*.dump 2>/dev/null | sort | tail -n 1)
[ -n "$latest" ] || { echo "no dump found in $BACKUP_DIR" >&2; exit 1; }
echo "checking $latest"

live=$(pg printenv POSTGRES_DB </dev/null)
[ -n "$live" ] || { echo "cannot read the live database name" >&2; exit 1; }
if [ "$live" = "$CHECK_DB" ]; then
  echo "refusing: $CHECK_DB is the live database" >&2
  exit 1
fi

# createdb fails if the name already exists, so an existing database is never touched or dropped.
pg sh -c 'exec createdb -U "$POSTGRES_USER" "$1"' sh "$CHECK_DB" </dev/null
created=1
pg sh -c 'exec pg_restore -U "$POSTGRES_USER" -d "$1" --no-owner --exit-on-error' sh "$CHECK_DB" <"$latest"

for table in User Company Order; do
  count=$(pg sh -c 'exec psql -U "$POSTGRES_USER" -d "$1" -v ON_ERROR_STOP=1 -At -c "$2"' \
    sh "$CHECK_DB" "SELECT count(*) FROM \"$table\"" </dev/null)
  echo "$table rows: $count"
done

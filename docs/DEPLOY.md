# Deploying Yolnoma TMS

This guide covers one long-running Linux host with Docker Compose v2.

## 1. What runs

| Service    | Image                  | Notes                                                                                       |
| ---------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `app`      | built from `Dockerfile` | `tsx server.ts --prod`: Next.js and Socket.io on one port (3000 in the container)          |
| `postgres` | `postgres:16-alpine`   | not published to the host                                                                   |
| `redis`    | `redis:7-alpine`       | password required, append-only file on, not published (it holds the sessions)               |
| `schema`   | same image as `app`    | one-off job (`tools` profile) that runs `prisma db push`                                    |

`app` listens on `127.0.0.1:${APP_PORT:-3000}` only. A reverse proxy on the same host serves HTTPS (section 7).

## 2. Environment variables

Create `.env.production` on the server (mode `600`, never committed). Compose reads it twice: `--env-file` fills the
`${...}` values in `docker-compose.prod.yml`, and `env_file` passes everything to the containers.

| Name | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | no | compose forces `production` |
| `APP_URL` | yes | the public HTTPS origin, for example `https://tms.example.com` (same-origin checks use it) |
| `DATABASE_URL` | yes | host must be `postgres`: `postgresql://<user>:<password>@postgres:5432/<db>` |
| `REDIS_URL` | yes | host must be `redis`: `redis://:<password>@redis:6379` |
| `SESSION_SECRET` | yes | long random value |
| `SOCKET_CORS_ORIGIN` | yes in practice | set to the same origin as `APP_URL`. The default is `http://localhost:3000`. |
| `SOCKET_PORT` | no | `server.ts` attaches Socket.io to the main port and does not read it. Leave it unset. |
| `SMS_PROVIDER`, `EMAIL_PROVIDER`, `TELEGRAM_PROVIDER`, `ROUTING_PROVIDER`, `STORAGE_PROVIDER` | no | `stub` (default) or `live`. Live adapters exist for Telegram and Web push only, see `docs/INTEGRATIONS.md`. |
| `TELEGRAM_BOT_TOKEN` | only if `TELEGRAM_PROVIDER=live` | |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | yes | used by the `postgres` container and, by hand, inside `DATABASE_URL` |
| `REDIS_PASSWORD` | yes | used by the `redis` container and, by hand, inside `REDIS_URL` |
| `APP_PORT`, `APP_TAG` | no | loopback port (default 3000) and image tag (default `latest`) |

Notes:

- The same Postgres and Redis passwords appear twice (their own variable and inside the URL). Change both together.
- Use hex passwords so they need no URL escaping.
- An empty value counts as unset (`src/lib/env.ts`).
- `GPS_PROVIDER` appears in `.env.example` but the env schema does not read it.
- `SEED_DEMO_PASSWORD` belongs to `prisma/seed.ts`. Do not run the seed in production.

Skeleton (replace every `<...>`):

```
APP_URL=https://<domain>
POSTGRES_USER=<name>
POSTGRES_PASSWORD=<random hex>
POSTGRES_DB=<name>
REDIS_PASSWORD=<random hex>
DATABASE_URL=postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@postgres:5432/<POSTGRES_DB>
REDIS_URL=redis://:<REDIS_PASSWORD>@redis:6379
SESSION_SECRET=<random>
SOCKET_CORS_ORIGIN=https://<domain>
SMS_PROVIDER=stub
EMAIL_PROVIDER=stub
TELEGRAM_PROVIDER=stub
ROUTING_PROVIDER=stub
STORAGE_PROVIDER=stub
```

Generate random values:

```bash
openssl rand -hex 24          # passwords
openssl rand -base64 48       # SESSION_SECRET
```

```powershell
# Windows PowerShell 5.1
$b = New-Object byte[] 24; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
($b | ForEach-Object { $_.ToString("x2") }) -join ""
```

**While `SMS_PROVIDER=stub`, nobody can sign in to a production instance.** The stub refuses to send when
`NODE_ENV=production`: requesting a code answers `SMS_UNAVAILABLE` (503) and nothing is logged. A live SMS provider
(Part 15) is required before anyone can use a production deployment. Compose forces `NODE_ENV=production`, so this
applies to every instance started from `docker-compose.prod.yml`.

## 3. First deploy

```bash
git clone <repo-url> yolnoma-tms && cd yolnoma-tms
# create .env.production, then:
chmod 600 .env.production
DC="docker compose -f docker-compose.prod.yml --env-file .env.production"

$DC build
$DC up -d postgres redis
$DC run --rm schema          # prisma db push, see section 4
$DC up -d app
curl -fsS http://127.0.0.1:3000/api/health
```

`/api/health` answers `200` with `{"status":"ok","checks":{"database":"ok","redis":"ok"}}`, or `503` with `degraded`
and `fail` next to the broken dependency. It exposes nothing else. Docker uses it as the container healthcheck and
you can point an uptime monitor at it.

## 4. Database schema: `prisma db push`, no migrations

The repository has **no `prisma/migrations` folder**. Every environment (dev, e2e, CI, production) gets its schema
from `prisma db push`, which compares `prisma/schema.prisma` with the live database and alters it directly. The
`db:migrate`, `db:deploy` and `db:reset` scripts in `package.json` are therefore not usable today: `migrate deploy`
has nothing to apply. This guide does not describe it for that reason.

What that means in production:

- **No history.** Nothing records which change ran when, and there is no SQL to review beforehand.
- **No rollback.** A push cannot be undone. The only way back is a backup.
- **Destructive changes.** Dropping a column or table, narrowing a type, or adding a required column without a
  default to a non-empty table makes `db push` stop and ask for `--accept-data-loss`. A rename is seen as drop plus
  create, which loses the data.
- **Invisible drift.** Staging and production can diverge without anyone noticing.
- **No concurrency protection.** Do not run two pushes at once.

What to do:

1. **Until migrations exist:**
   - Take a backup before every push (section 6).
   - Rehearse the push on a restored copy of the production dump.
   - Run it only through the `schema` service.
   - Never add `--accept-data-loss` to production without a fresh, tested backup.
   - Make breaking changes in two releases: add the new column, copy the data, then remove the old one later.
2. **Before the first real customer data (recommended): move to migrations.**
   1. On a dev machine, create the baseline from the current schema. Use bash or Git Bash: Windows PowerShell 5.1
      writes `>` redirects as UTF-16, which breaks the SQL file.

      ```bash
      mkdir -p prisma/migrations/0_init
      npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/0_init/migration.sql
      ```

      Newer Prisma 6 releases may spell the flag `--to-schema`; check `npx prisma migrate diff --help`.
   2. On every database that was created by `db push` (dev, production), mark the baseline as already applied:
      `npx prisma migrate resolve --applied 0_init`.
   3. From then on, change the schema with `prisma migrate dev`. Run `prisma migrate deploy` in the `schema` service
      and in CI, so CI tests what production runs.

## 5. Updating and rolling back

```bash
git pull
$DC exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > pre-update-$(date +%F-%H%M).dump
APP_TAG=$(date +%Y%m%d-%H%M) $DC build app
APP_TAG=<same tag> $DC run --rm schema
APP_TAG=<same tag> $DC up -d app
```

A rollback restarts the previous image with `APP_TAG=<old tag> $DC up -d app`. It does not undo a schema push. If the
push changed the database in a way the old code cannot read, restore the pre-update dump.

## 6. Backup and restore

Postgres holds all business data, including phone numbers and GPS points. The scripts run on the host from any
directory and use `.env.production` (override with `ENV_FILE`). The paths below assume the repo is in
`/opt/yolnoma-tms`.

### Nightly backup

`scripts/backup-db.sh` writes `backups/tms-YYYYMMDD-HHMMSS.dump` (mode `600`) and, after a successful dump, deletes
dumps older than 14 days. `BACKUP_DIR` and `BACKUP_KEEP_DAYS` change the defaults. Add to the crontab of a user that
may run Docker (02:00, server time):

    0 2 * * * sh /opt/yolnoma-tms/scripts/backup-db.sh 2>&1 | logger -t tms-backup

Run it once by hand after installing it. Read the results with `journalctl -t tms-backup`.

### Copies off the server

A dump on the same disk is lost with the server. Copy each day's dump to another machine, encrypted. Options:

- Encrypt each file with a `gpg` public key, then copy the `.gpg` file (for example with `scp` or `rsync`). Keep the
  private key off this server, in two safe places. Without it the copies cannot be read.

      gpg --encrypt --recipient <key-id> backups/tms-<timestamp>.dump

- Copy to an encrypted volume (for example LUKS) on a machine you control, over SSH.

The 14-day cleanup covers only the local folder: decide how long off-server copies are kept. Where they are stored
matters for personal-data rules (see `docs/RELEASE_CHECKLIST.md`).

### Restore into the live database

This **replaces** all current data. Rehearse it on staging first.

    cd /opt/yolnoma-tms
    DC="docker compose -f docker-compose.prod.yml --env-file .env.production"
    DUMP=backups/tms-<timestamp>.dump       # decrypt an off-server copy first

    $DC stop app
    # Save the current state. The long retention stops this run from deleting the dump you are restoring.
    BACKUP_KEEP_DAYS=3650 sh scripts/backup-db.sh
    $DC exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
    $DC exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
    $DC exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$DUMP"

Run the next command **only if the schema changed** since the dump was taken (the app image must be the version you
are about to start):

    $DC run --rm schema

Then start the app and check it:

    $DC up -d app
    curl -fsS http://127.0.0.1:3000/api/health

Stop if any step fails. If the current database is too damaged to dump, skip the backup step and keep the volume
untouched until you have a copy of it.

### Monthly restore check

**An untested backup is not a backup.** `scripts/restore-check.sh` restores the newest dump into the throwaway
database `tms_restore_check`, prints row counts for `User`, `Company` and `Order`, drops it and prints `OK` or
`FAIL`. It needs free disk space for a second copy of the database.

    sh scripts/restore-check.sh

Run it on the first working day of each month and compare the counts with what you expect. As a cron reminder:

    0 4 1 * * sh /opt/yolnoma-tms/scripts/restore-check.sh 2>&1 | logger -t tms-restore-check

If a run was killed and left the database behind, the next run fails at `createdb`; drop `tms_restore_check` by hand.

### Redis needs no backup

Redis holds sessions, pending sign-in codes and rate-limit counters. All are disposable: losing Redis logs everyone
out, users sign in again, and no business data is lost.

## 7. HTTPS

Run a reverse proxy on the host and forward to `127.0.0.1:3000`. It must pass WebSocket upgrades (Socket.io).
`APP_URL` and `SOCKET_CORS_ORIGIN` must be the public `https://` origin.

Caddy (gets and renews certificates by itself and proxies WebSockets without extra settings):

```
tms.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
```

nginx needs `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;`,
`proxy_set_header Connection "upgrade";`, a long `proxy_read_timeout`, and certificates from certbot. Open only
ports 80 and 443 in the firewall. Postgres and Redis are not published and must stay that way.

## 8. Logs and rotation

- The app, Postgres and Redis log to stdout. Compose keeps at most 5 files of 10 MB per service (`json-file`), so
  container logs rotate by themselves.
- Read them with `$DC logs --tail 200 app`.
- Rotate the reverse proxy's own log files (Caddy rolls its file logs by default; use `logrotate` for nginx).
- Keep phone numbers, OTP codes, GPS coordinates and session tokens out of logs. Forwarded logs are personal data too.

## 9. The custom server needs a long-running host

`server.ts` creates one Node HTTP server, hands requests to Next.js and attaches the Socket.io gateway to the same
server. `next start` does not run it, so a plain Next.js hosting setup loses the realtime features (live map, driver
location).

- Run **exactly one `app` container.** No Socket.io Redis adapter is installed, so several replicas would not share
  realtime events.
- `server.ts` has no graceful-shutdown handler. `init: true` in compose makes `docker stop` end the process
  cleanly; open sockets are dropped and clients reconnect.
- Restarts are handled by `restart: unless-stopped`.

## 10. Do not deploy to serverless

Do not run this app on Vercel, Netlify, AWS Lambda, Cloud Functions or similar:

- They run short-lived request handlers, not a long-lived `server.ts`, so the Socket.io gateway cannot run.
- Each invocation opens its own Prisma and Redis connections, which exhausts Postgres connection limits.
- Data location and backup control are harder to guarantee (see the personal-data review in the release checklist).

Use a VM or bare-metal host you control.

## Sign-in codes over Telegram
- Set `OTP_CHANNEL=telegram` and `TELEGRAM_BOT_USERNAME`. In production also set `TELEGRAM_PROVIDER=live` with `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`.
- Register the webhook: `npx tsx scripts/telegram-webhook.ts set https://host`.
- Check: open the bot, send `/start login`, share your contact, and sign in with the code.

## Daily cleanup of the webhook log
The `WebhookLog` table keeps one row per provider event for idempotency and is purged after 30 days. Nothing runs this automatically, so schedule it once a day on the host (for example 03:00):

    0 3 * * * cd /path/to/tms && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T app node_modules/.bin/tsx scripts/purge-webhook-logs.ts

Check by running the same command by hand: it prints how many rows were removed.

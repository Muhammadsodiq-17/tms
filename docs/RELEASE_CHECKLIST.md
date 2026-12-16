# Release checklist

Run through this before every production release, and fully before the first one.

**State today:** Telegram and Web push have live adapters (see `docs/INTEGRATIONS.md`). SMS, e-mail, routing and
storage have none, so they cannot be switched to live yet.

## 1. Switch integrations to live one at a time

Never flip several `*_PROVIDER` variables in one release. For each of `EMAIL_PROVIDER`, `TELEGRAM_PROVIDER`,
`SMS_PROVIDER`, `ROUTING_PROVIDER`, `STORAGE_PROVIDER`:

- [ ] Test it on staging first with real provider credentials (names only in `.env.production`, never in git).
- [ ] Set that one variable to `live`, restart `app`, run one real end-to-end action through it.
- [ ] Watch the logs and the provider dashboard for at least a day (failures, rate limits, cost).
- [ ] Only then start the next integration.
- [ ] Know the rollback: set the variable back to `stub` and restart `app`.
- [ ] `TELEGRAM_PROVIDER=live` also needs `TELEGRAM_BOT_TOKEN`; the app refuses to start without it.

## 2. Sign-in and demo data

- [ ] `SMS_PROVIDER=live` works (Part 15). The stub refuses to send when `NODE_ENV=production` (requesting a code
      answers `SMS_UNAVAILABLE`, 503), so a production instance with `SMS_PROVIDER=stub` cannot be signed in to.
- [ ] A real code arrives on a real phone and signs in an existing account and creates a new company.
- [ ] `prisma db seed` was not run in production; no demo company or accounts exist; `SEED_DEMO_PASSWORD` is unset.
- [ ] The session cookie is sent with the `Secure` flag when `APP_URL` is `https://`.

## 3. Rotate secrets

- [ ] `SESSION_SECRET` (check what it protects first; rotating it may sign everyone out).
- [ ] Postgres password: change it in Postgres and in both `POSTGRES_PASSWORD` and `DATABASE_URL`.
- [ ] Redis password: both `REDIS_PASSWORD` and `REDIS_URL`.
- [ ] `TELEGRAM_BOT_TOKEN` and every live provider key, especially any that appeared in a chat, ticket or CI log.
- [ ] Restart `app` and confirm `/api/health` shows `ok` for the database and Redis.

## 4. Backups

- [ ] The daily `scripts/backup-db.sh` cron is installed, and today's dump exists in `backups/` with mode `600`.
- [ ] `sh scripts/restore-check.sh` prints `OK`, and the row counts match what you expect.
- [ ] Off-server copies are encrypted, and one was decrypted with the key that is kept off the server.
- [ ] The full restore (`docs/DEPLOY.md`, section 6) was rehearsed on staging and the app started on it.
- [ ] Write down how long the restore took and who runs it, and who runs the monthly restore check.
- [ ] Take a dump immediately before each `prisma db push` on production.

## 5. Document templates

Compare the generated PDFs with the **current official forms**, not with an older copy:

- [ ] TTN (transport waybill): required fields, order, signatures and stamps.
- [ ] CMR: field numbers and wording against the convention form.
- [ ] Invoice: seller and buyer identifiers, tax and VAT fields and rates, currency, amount in words, numbering.
- [ ] Check the uz, ru and en labels and the BigInt minor-unit amounts and rounding on each form.
- [ ] Record who checked, on what date, and which version of each form.

## 6. Personal data and data localization

The system stores phone numbers (users, drivers, clients), driver names and GPS locations of drivers.

- [ ] Inventory where they live: the Postgres volume, **backups and off-host copies**, Redis sessions, logs.
- [ ] Inventory what leaves the system: SMS, e-mail and Telegram providers, and routing (coordinates) once live.
- [ ] Check the current Uzbekistan personal-data law with a lawyer: any requirement to store citizens' data on
      servers in Uzbekistan, any database registration or notification, and rules on cross-border transfer. I did not
      verify the current text.
- [ ] Confirm the hosting country of the app server, database and backup storage satisfies that review.
- [ ] Decide a legal basis and driver notice or consent for location tracking, and a retention period for GPS
      points, with a way to delete older ones.
- [ ] Confirm logs and error reports contain no phone numbers, OTP codes or coordinates.

## 7. Go / no-go

- [ ] CI is green on the release commit (lint, unit, build, typecheck, e2e with no skipped specs, Docker build).
- [ ] `/api/health` returns `ok` after the deploy, and one manual order-to-invoice walkthrough works.

## Sign-in codes over Telegram
- Set `OTP_CHANNEL=telegram` and `TELEGRAM_BOT_USERNAME`. In production also set `TELEGRAM_PROVIDER=live` with `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`.
- Register the webhook: `npx tsx scripts/telegram-webhook.ts set https://host`.
- Check: open the bot, send `/start login`, share your contact, and sign in with the code.

## Telegram sign-in: number recycling (SIM recycling)
- `TelegramPhone` maps a phone to the Telegram chat that shared it. If an operator gives the number to a new person, sign-in codes still go to the previous owner's chat until the new owner shares their own contact.
- Decide before launch: expire `TelegramPhone.verifiedAt` (for example after 90 days, ask for the contact again) or accept the risk for the first customers.
- Tell the first customers that people without Telegram cannot sign in while `OTP_CHANNEL=telegram`.

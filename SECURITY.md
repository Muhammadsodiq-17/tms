# Security notes: Yo'lnoma TMS

## Sessions and cookies
- Sign-in is by one-time code, sent by SMS or Telegram (`OTP_CHANNEL`). Each login creates a new session token in the `tms_session` cookie.
- The `tms_session` cookie is `HttpOnly`, `SameSite=Lax` and `Path=/`, and carries `Secure` in production (`buildCookie` in `src/server/auth/session.ts`, called with `secure: deps.isProduction`).
- The language cookie `tms_locale` is the one cookie scripts can read: it is not `HttpOnly`. It is set with `SameSite=Lax`.
- State-changing handlers check `Origin`. A request without that header is allowed.
- The proxy (`src/proxy.ts`) only checks that a cookie exists; API guards do the real check.

## Rate and size limits
- Code requests are limited by phone and IP, code checks by IP, invites to 30 per hour per company.
- The Telegram bot counts code requests per phone on its own counter, 10 per 10 minutes (`OTP_BOT_PHONE_POLICY`), and does not use up the web quota of 3 per 10 minutes. The bot accepts only the sender's own contact in a private chat.
- IP comes from the first `X-Forwarded-For` hop, so the proxy must overwrite that header.
- JSON bodies are limited to 65,536 characters.
- On the Telegram channel the response is the same whether or not a chat is found. A small timing difference remains, because only a found chat triggers a call to Telegram.
- Document uploads are limited to 10 MiB (`MAX_UPLOAD_BYTES`). A declared `Content-Length` above the limit plus a small envelope, or a parsed file above the limit, is refused with 413 `FILE_TOO_LARGE`.
- Driver proof-of-delivery uploads are limited to 8 MiB (`MAX_POD_BYTES`), with the same 413 refusal.
- Order imports are limited to 2 MiB (`MAX_IMPORT_BYTES`). A larger declared length or file is refused with 413 `IMPORT_TOO_LARGE`.
- GPS ingest bodies are limited to 256 KiB and Telegram webhook bodies to 64 KiB (413 `BODY_TOO_LARGE`).
- A document or import upload that arrives without a `Content-Length` header skips the early check and is limited only after the body has been read, so the reverse proxy should cap request body size as well.

## Tenant scoping and roles
- `companyId` comes from the signed-in user's row, never from the request.
- SUPERADMIN has no company and cannot be created through signup or invite.

## Exceptions in tests/route-guards.test.ts

### PUBLIC (no session expected)
| Route | Reason |
|---|---|
| health | Readiness probe for Docker and uptime monitors; answers only ok/fail per dependency, no error text |
| auth/request-otp | Starts sign-in; rate limited |
| auth/verify-otp | Completes sign-in; checks the code |
| auth/logout | Must work without a valid session |
| company | Signup; needs a signup ticket |
| public/verify/[qrToken] | QR document check by token |
| telegram/webhook | Called by Telegram; `X-Telegram-Bot-Api-Secret-Token` compared in constant time, `update_id` processed once |

### NO_ROLE_CHECK (anonymous calls are still tested)
| Route | Reason |
|---|---|
| auth/me, me/preferences | The user's own account |
| notifications, notifications/preferences | The user's own notifications and channel settings. Company and user come from the session (`requireCompany`) and are passed to every repository call; writes check `Origin`. A list returns at most 50 items and one mark-read call takes at most 100 ids |
| push/subscribe | The user's own browser subscription. Company and user come from the session and are passed to every repository call; POST and DELETE check `Origin`. The endpoint must be an https URL of at most 2048 characters, the keys may hold URL-safe characters only, and subscriptions per user are capped (`MAX_PUSH_SUBSCRIPTIONS`, 409 `PUSH_LIMIT`). GET returns only the public VAPID key and whether the user has a subscription |
| telegram/link | The user's own chat link |
| tour | The user's own tour progress |
| gps/ingest | Device call with an API key, not a user role |

### OPEN_METHODS
| Method and route | Reason |
|---|---|
| GET onboarding/demo | Read-only. Any signed-in user of the company may read the onboarding status of their own company (`companyId` comes from the session). POST and DELETE on the same route need SETTINGS EDIT, a same-origin request and a writable subscription. Why GET is open to every member: **TODO (owner to fill in)** |

## Blocked companies
- Users of an inactive company load as blocked, which refuses sign-in and session requests.
- The Telegram bot requires the linked user to be `ACTIVE`.
- The public tracking link rejects inactive companies.
- GPS ingest looks the API key up together with `company.isActive` and `deletedAt`, so a blocked company's trackers are refused.
- Public document verify (`public/verify/[qrToken]`) looks the document up together with `deletedAt: null` and the company's `isActive` and `deletedAt`, so documents of blocked or deleted companies answer 404. It returns only type, number, validity and company name.
- Tracking point (`POST /api/tracking/point`) needs a driver session and a matching `Origin`, and only accepts a point for the driver's own active order that is at most 5 minutes old. The user repository maps a user of an inactive company (`company.isActive = false`) to `BLOCKED`, so the session guards refuse that driver.
- Telegram linking: a signed-in user creates a one-time code (`POST /api/telegram/link`) and only its hash is stored. Claiming a code in the bot checks the code, its expiry, that the company is active and not deleted, and that the user is `ACTIVE`. Otherwise nothing is linked and the bot answers like for any invalid code.
- After linking, every bot action loads the user and answers "not linked" unless the user is `ACTIVE`. A user of an inactive company loads as `BLOCKED`, so the bot does nothing for them.

## API keys, tokens and secrets
- The GPS API key is returned once, on create or rotate. Only its hash (`hashToken`) and a 12-character prefix are stored.
- Invite and tracking link tokens are stored hashed.
- Secrets stay in environment variables, never in the repository or logs.

## Audit
- The company owner can read audit entries. Secret fields are redacted on read.
- Entries written with `recordAudit` are best effort: a failed write does not stop the request.

## Personal data
- Stored: names, phones, emails, lead contacts, GPS locations, IP addresses and user agents.
- Telegram sign-in stores a phone-to-chat mapping (`TelegramPhone`), only from a contact the sender shared as their own.
- A stored contact counts for 90 days (`PHONE_VERIFICATION_MAX_AGE_MS`, measured from `verifiedAt`). After that the web sign-in no longer sends codes to that chat until the user shares the contact again with the bot, which starts a new 90 days. A chat linked in the settings is a separate mechanism and is not affected.
- Retention: webhook logs are deleted after 30 days (`WEBHOOK_RETENTION_MS`, `scripts/purge-webhook-logs.ts`). That is the only retention job in `scripts`, so stored document files are kept. Documents and companies are soft-deleted (`deletedAt`). Sessions and sign-in codes live in Redis with a time limit.
- Deletion requests: the application has no deletion-request flow.
- Legal basis: **TODO (owner to fill in).** Not decided in this repository.

## Backups
- Postgres is dumped daily by `scripts/backup-db.sh` (host cron). Local dumps have mode `600` and are kept 14 days.
- Copies that leave the server must be encrypted at rest (gpg or an encrypted volume). The key is kept off the server.
- Restore test: `scripts/restore-check.sh` monthly, and a full restore rehearsal before the first release.
- Redis (sessions, sign-in codes) is not backed up; losing it signs everyone out.

## Document templates
- TTN, CMR and invoice templates must be verified against current official requirements before use.

## Plan changes need approval

- A company cannot change its plan or switch on an add-on by itself. It files a request; only a SUPERADMIN approves or rejects it.
- `POST /api/billing/subscription` and add-on `activate` answer 409 `PLAN_CHANGE_REQUIRES_APPROVAL` in every environment.
- One open request per company is enforced by a unique column. Approval claims the pending row in one transaction.
- Submit, approve and reject are audited. No card data is stored.
- No API creates or promotes a SUPERADMIN.

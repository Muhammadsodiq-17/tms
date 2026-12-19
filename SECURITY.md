# Security notes: Yo'lnoma TMS

## Sessions and cookies
- Sign-in is by one-time code, sent by SMS or Telegram (`OTP_CHANNEL`). Each login creates a new session token in the `tms_session` cookie.
- The `tms_session` cookie is `HttpOnly`, `SameSite=Lax` and `Path=/`, and carries `Secure` in production (`buildCookie` in `src/server/auth/session.ts`, called with `secure: deps.isProduction`).
- The language cookie `tms_locale` is the one cookie scripts can read: it is not `HttpOnly`. It is set with `SameSite=Lax`.
- State-changing handlers check `Origin`. A request without that header is allowed.
- The proxy (`src/proxy.ts`) only checks that a cookie exists; API guards do the real check.

## Rate and size limits
- Code requests are limited by phone and IP, code checks by IP, invites to 30 per hour per company.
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
| notifications, notifications/preferences | The user's own notifications; scoping to verify |
| push/subscribe | The user's own device; scoping to verify |
| telegram/link | The user's own chat link |
| tour | The user's own tour progress |
| gps/ingest | Device call with an API key, not a user role |

### OPEN_METHODS
| Method and route | Reason |
|---|---|
| GET onboarding/demo | Read-only. Any signed-in user of the company may read the onboarding status of their own company (`companyId` comes from the session). POST and DELETE on the same route need SETTINGS EDIT, a same-origin request and a writable subscription |

## Blocked companies
- Users of an inactive company load as blocked, which refuses sign-in and session requests.
- The Telegram bot requires the linked user to be `ACTIVE`.
- The public tracking link rejects inactive companies.
- GPS ingest looks the API key up together with `company.isActive` and `deletedAt`, so a blocked company's trackers are refused.
- **Known gap:** public document verify (`public/verify/[qrToken]`) does not check whether the company is active. It is read-only.
- Tracking point and Telegram webhook account linking: blocking behaviour to verify.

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
- Retention, deletion requests and legal basis: to verify.

## Backups
- Postgres is dumped daily by `scripts/backup-db.sh` (host cron). Local dumps have mode `600` and are kept 14 days.
- Copies that leave the server must be encrypted at rest (gpg or an encrypted volume). The key is kept off the server.
- Restore test: `scripts/restore-check.sh` monthly, and a full restore rehearsal before the first release.
- Redis (sessions, sign-in codes) is not backed up; losing it signs everyone out.

## Document templates
- TTN, CMR and invoice templates must be verified against current official requirements before use.
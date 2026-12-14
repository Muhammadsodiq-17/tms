# Security notes: Yo'lnoma TMS

## Sessions and cookies
- Sign-in is by SMS one-time code. Each login creates a new session token in the `tms_session` cookie.
- Cookies are marked secure in production. HttpOnly and SameSite: to verify.
- State-changing handlers check `Origin`. A request without that header is allowed.
- Middleware only checks that a cookie exists; API guards do the real check.

## Rate and size limits
- Code requests are limited by phone and IP, code checks by IP, invites to 30 per hour per company.
- IP comes from the first `X-Forwarded-For` hop, so the proxy must overwrite that header.
- JSON bodies are limited to 65,536 characters.
- Document and import upload limits: to verify.

## Tenant scoping and roles
- `companyId` comes from the signed-in user's row, never from the request.
- SUPERADMIN has no company and cannot be created through signup or invite.
- Users of an inactive company load as blocked. GPS ingest is not yet covered.

## API keys, tokens and secrets
- The GPS API key is returned once, on create or rotate. Hashed storage: to verify.
- Invite and tracking link tokens are stored hashed.
- Secrets stay in environment variables, never in the repository or logs.

## Audit
- Audit entries are readable by the company owner. Secret fields are redacted on read.
- Login, export, import and rate-change entries are best effort: a failed write does not stop the request.

## Personal data
- Stored: names, phones, emails, lead contacts, GPS locations, IP addresses and user agents.
- Retention, deletion requests and legal basis: to verify.

## Backups
- Schedule, encryption and restore testing: to verify.

## Document templates
- TTN, CMR and invoice templates must be verified against current official requirements before use.
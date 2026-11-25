# Tashuv TMS

Transport management system for logistics companies in Uzbekistan.
Next.js (App Router), TypeScript, Tailwind CSS, PostgreSQL, Prisma, Redis, Socket.io.

## Requirements
- Node.js 20.9 or newer
- Docker (PostgreSQL and Redis for development)

## First run
1. Copy `.env.example` to `.env` and fill every value yourself. Names only are committed; never commit `.env`.
   - `DATABASE_URL` must match `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` and `POSTGRES_PORT`
     (format: `postgresql://USER:PASSWORD@localhost:PORT/DB`).
   - `REDIS_URL` format: `redis://localhost:REDIS_PORT`.
   - `SESSION_SECRET` needs at least 32 random characters.
   - `SEED_DEMO_PASSWORD` (optional, min 8 chars) sets the password of the demo users.
2. `npm install`
3. `npm run db:up`
4. `npm run db:migrate` (first time: name the migration `init`)
5. `npm run db:seed` (safe to run again)
6. `npx playwright install chromium`
7. `npm run dev` and open http://localhost:3000

## Scripts
| Script | What it does |
|---|---|
| `npm run typecheck` | TypeScript, no emit |
| `npm run lint` | ESLint (`no-explicit-any` is an error) |
| `npm test` | Vitest unit tests |
| `npm run test:e2e` | Playwright flows (starts its own dev server on port 3100) |
| `npm run build` | Production build |
| `npm run check` | All of the above, in order |

## Rules the code follows
- Money is integer minor units plus a currency. Exchange rates are integers scaled by 10^12 (see `src/lib/money.ts`).
- Every business table has `companyId`; every query is scoped by the session's company.
- External services have `stub` and `live` modes chosen by env; stub is the default.
- Secrets are never committed; API keys issued to customers are shown once and stored hashed.

## Demo data
`npm run db:seed` creates plans, add-ons, one demo company ("Demo Logistika"), default permissions,
vehicle kinds, cargo categories with compatibility rules, demo users with fake phone numbers
(+998900000000 to +998900000006) and demo exchange rates (illustrative values, not market data).

## Not in this part
Sign-in, dashboards and API routes arrive in later parts. The `/login` links on the landing page do not resolve yet.
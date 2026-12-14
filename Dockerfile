# syntax=docker/dockerfile:1
#
# Production image for Yolnoma TMS.
#
# The app runs through the custom server (server.ts): it starts Next.js and attaches the Socket.io
# gateway to the same HTTP port. `next start` does not do that, so it is not used here.
#
# tsx (runs server.ts) and the prisma CLI (schema push) are devDependencies, so node_modules is kept
# whole: no `npm prune`. The image is larger, but both tools stay available at runtime.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
# prisma/ must be present first: the postinstall script runs `prisma generate`.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
# Build-time placeholders only: they exist for this one command and are not stored in the final image.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    REDIS_URL="redis://localhost:6379" \
    APP_URL="http://localhost:3000" \
    SESSION_SECRET="build-only-placeholder-not-used-at-runtime" \
    npm run build

FROM base AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
RUN chown node:node /app
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node_modules/.bin/tsx", "server.ts", "--prod"]
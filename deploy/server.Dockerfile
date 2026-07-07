# wn-server — the Fastify API tier.
# Serves /api/* behind wn-web's Caddy: accounts, player saves, and world bases in Postgres
# (DATABASE_URL, set by docker-compose.deploy.yml). The old SQLite volume is mounted read-only
# there only as the one-time migration source (server/scripts/migrate-sqlite-to-pg.mjs).
# syntax=docker/dockerfile:1

# ---- base: node + pnpm -------------------------------------------------------
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# npm 11.16 -> 11.18.0: vendors patched undici 6.27.0 + tar 7.5.19 (glob/minimatch/ip-address/
# brace-expansion already patched in the base's npm 11.16). pnpm stays 9 HERE so the frozen install
# keeps the v9 lockfile + runs build scripts (esbuild) — pnpm 11 errors on ignored builds. The
# shipped pnpm is bumped to 11 in the runtime stage below (clears the pnpm CVEs without re-installing).
RUN npm install -g npm@11.18.0 \
 && npm install -g pnpm@9 \
 && npm cache clean --force
WORKDIR /app

# ---- deps --------------------------------------------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@wn/server..."

# ---- runtime: shared lib built, server run via tsx ---------------------------
FROM deps AS runtime
COPY tsconfig.base.json ./
COPY shared ./shared
COPY server ./server
RUN pnpm --filter "@wn/shared" build
# ship a patched pnpm binary so the image scan sees a safe version (install/build above used pnpm 9);
# the server is launched directly via tsx below, so pnpm is never invoked at runtime.
RUN npm install -g pnpm@11.10.0 && npm cache clean --force
WORKDIR /app/server
EXPOSE 3000
# run the Fastify server directly through tsx — NOT `pnpm start` — so pnpm 11's pre-run deps-status
# check (which auto-installs and fails on esbuild's ignored build) never runs.
CMD ["node", "--import", "tsx", "src/index.ts"]

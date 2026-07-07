# wn-web — the dev-environment front door.
# Builds the Vite static bundle (same pipeline as client/Dockerfile) and serves
# it with Caddy. Static now; ready to reverse-proxy /api to the server later.
# syntax=docker/dockerfile:1

# ---- base: node + pnpm -------------------------------------------------------
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install -g pnpm@9
WORKDIR /app

# ---- deps --------------------------------------------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY shared/package.json ./shared/
COPY client/package.json ./client/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@wn/client..."

# ---- build: shared lib + Vite static bundle ----------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY shared ./shared
COPY client ./client
RUN pnpm --filter "@wn/shared" build \
 && pnpm --filter "@wn/client" build

# ---- runtime: static files via Caddy ----------------------------------------
FROM caddy:2-alpine AS runtime
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/client/dist /srv/www
EXPOSE 80

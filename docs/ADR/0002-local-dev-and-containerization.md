# ADR-0002: Local Dev & Containerization

**Status:** Proposed — partially superseded by [ADR-0005](0005-devops-foundation.md) (2026-07-07: Dockerfiles consolidated into deploy/, app-profile dropped, redis→valkey).
**Date:** 2026-06-26
**Deciders:** the maintainer
**Related:** [ADR-0001](0001-tech-stack-and-architecture.md) (the stack this containerizes)

## Context

ADR-0001 commits to a TypeScript monorepo (React+Pixi client, Node+Fastify server, shared rules
library) backed by **PostgreSQL** and **Redis** (BullMQ). We want a reproducible toolchain so any
machine/agent runs the same versions, and a one-command local environment. **No app code exists
yet** — so the immediately useful artifact is the **dev datastores**, with app images written
ahead of time and activated once the apps are scaffolded.

## Decision

| Concern | Choice |
|---|---|
| Runtime | **Node 24** (Active LTS) — `node:24-bookworm-slim` base images |
| Package manager | **pnpm** + **pnpm workspaces** (packages: `shared`, `server`, `client`) |
| Package names | `@wn/shared`, `@wn/server`, `@wn/client` |
| Database | **PostgreSQL 17** (`postgres:17-bookworm`). PostGIS deferred per ADR-0001. |
| Cache / jobs | **Redis 7** (`redis:7-alpine`) |
| Local env | **Docker Compose** — `db` + `redis` run by default; `server` + `client` behind the **`app`** profile (build once code exists) |
| Prod images | **Multi-stage** — server → slim Node runtime via `pnpm deploy`; client → static build served by **nginx** |
| Config | `.env` (copy from `.env.example`); never commit secrets |

**pnpm version:** installed in images via `npm i -g pnpm@9` to avoid corepack exact-version
pinning churn; pin a specific version here once the lockfile is generated.

## What runs today vs. later

- **Today:** `docker compose up -d` → Postgres + Redis. Usable for schema/prototyping immediately.
- **Once `shared/server/client` have `package.json` + source:** `docker compose --profile app up
  --build` brings up the full stack. The Dockerfiles are written for that target now; their
  `COPY shared/package.json` etc. resolve only after those files exist.

## Options Considered

- **Compose for dev vs. devcontainers/k8s.** Compose is the lowest-friction fit for a solo/small
  team and matches the modest service set. Kubernetes is deferred until there's something to
  scale.
- **pnpm vs. npm/yarn.** pnpm's workspace + `deploy` support is the cleanest for our
  client/server/shared layout (the shared library is imported by both); it makes lean prod images
  straightforward. 
- **client served by nginx vs. Node.** The client is a static SPA build — nginx is smaller and
  simpler than a Node static server.

## Consequences

- **Easier:** identical toolchain everywhere; `docker compose up -d` for datastores from day one;
  prod images already designed.
- **Harder / to revisit:** the `app`-profile images can't build until the workspace is scaffolded
  (expected). Pin the exact pnpm version and add a real `pnpm-lock.yaml` when scaffolding. Add an
  SPA-fallback nginx config when client routing lands.

## Action Items

1. [x] `docker-compose.yml` (db + redis now; server/client behind `app` profile)
2. [x] `server/Dockerfile`, `client/Dockerfile` (multi-stage, monorepo-aware)
3. [x] `.dockerignore`, `.env.example`, workspace manifests (`pnpm-workspace.yaml`,
       root `package.json`, `tsconfig.base.json`)
4. [ ] Scaffold `shared/` first (the rules lib), then `server/`, then `client/` — each with its
       `package.json` — at which point the `app` profile builds.
5. [ ] Generate `pnpm-lock.yaml`; pin exact pnpm version in this ADR.

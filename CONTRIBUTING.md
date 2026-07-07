# Contributing to Wasteland Nations

Thanks for your interest! This is a TypeScript monorepo (pnpm workspaces): a React + PixiJS client,
a Node + Fastify server, and a shared rules library imported by both.

## Source of truth

**`docs/` is the single source of truth for game design and architecture.** Code implements what is
specified there — it does not invent mechanics on the fly. If a rule is missing, write (or update)
the spec first, then implement it. Architecture decisions are captured as ADRs in
[`docs/ADR/`](docs/ADR).

## Prerequisites

- **Node 24** and **pnpm** — the toolchain is pinned in
  [ADR-0002](docs/ADR/0002-local-dev-and-containerization.md).
- **Docker** (for Postgres, via `docker compose`).

## Getting started

```bash
pnpm install
pnpm --filter @wn/shared build   # shared emits the types the others import — build it first
pnpm -r typecheck
pnpm -r test
```

- Client dev server: `pnpm --filter @wn/client dev`
- API server: `pnpm --filter @wn/server dev`

Build order is always `shared/` → `server/` / `client/`.

## Workspace layout

- **`shared/`** — the rules library (game logic, the deterministic combat sim, the catalog). Pure and
  deterministic, imported by both client and server. Anything that must agree on both sides lives here.
- **`server/`** — Fastify API; owns authoritative state and validates actions with the shared rules.
- **`client/`** — React + PixiJS; a camera over the shared sim.

## Coding standards

- Match the style, naming, and structure of the surrounding code.
- Keep the deterministic battle sim deterministic: no wall-clock and no `Math.random()` in sim paths —
  seed everything (see [combat.md](docs/MECHANICS/combat.md)).
- Prefer editing an existing spec/ADR over describing a decision only in a pull request.

## Pull requests

1. Branch from `dev`.
2. Make sure `pnpm -r typecheck`, `pnpm -r build`, and `pnpm -r test` all pass — CI runs the same checks.
3. Open a PR against `dev` with a clear description of the change and which spec/ADR it implements.
4. CI must be green before merge.

## License

By contributing, you agree that your contributions are licensed under the project's
[AGPL-3.0](LICENSE) license.

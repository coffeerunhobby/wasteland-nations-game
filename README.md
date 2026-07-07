# Wasteland Nations

A post-apocalyptic **isometric base-builder / social RTS** for the browser. Salvage a ruined
world, rebuild a settlement from scrap, train survivors, and raid rival camps in deterministic,
replayable battles.

Built as a TypeScript web game — React + PixiJS client, Node + Fastify server, a shared rules
library used by both, relational persistence, and a lazy-time simulation so the world keeps
ticking while you're away.

## Source of truth

**[`/docs`](docs/README.md) is the single source of truth.** Code implements what is specified
there — it does not invent mechanics on the fly. See [docs/README.md](docs/README.md) for the
contract and full index.

## Repository layout

```
docs/                         ← SOURCE OF TRUTH (see docs/README.md)
  DESIGN/                     Pillars, open questions
  ADR/                        Architecture Decision Records
  ECONOMY/ MECHANICS/ WORLD/ LORE/   System specs (filled per system)
client/                       React + PixiJS (TypeScript)        [implements docs]
server/                       Node + Fastify (TypeScript)        [implements docs]
shared/                       Shared rules library (TypeScript)  [imported by both]
requests/                     Art handoff queue (TODO.md = sprite specs)
assets/                       Media (sprites/ art-reference/ …)
```

## Local development

Toolchain is pinned in [ADR-0002](docs/ADR/0002-local-dev-and-containerization.md) (Node 24,
pnpm workspaces, Postgres 17, Redis 7).

```bash
cp .env.example .env
docker compose up -d            # Postgres + Redis
# once shared/server/client are scaffolded:
docker compose --profile app up --build
```

The app Dockerfiles build once the apps have `package.json` + source. Build order: `shared/` →
`server/` → `client/`.

## Who does what

- **Engine & specs** — design specs/ADRs and the engine (`client/ server/ shared/`).
- **Art** — sprites/atmosphere produced from precise specs in [`requests/TODO.md`](requests/TODO.md);
  accepted art lands in `assets/sprites/`.
- Decisions live in `docs/` (ADRs/specs), never only in chat, so every contributor reads the same
  source of truth.

## Status

**Architecture**
- [x] Tech stack decided → [ADR-0001](docs/ADR/0001-tech-stack-and-architecture.md) (TypeScript web-first)
- [x] Repo set up as docs-as-source-of-truth (`/docs` + `/client` `/server` `/shared`)

**Engine**
- [x] **Rendering** — `shared` (iso projection core) + `client` (React + Pixi v8) draw the
      isometric grid. Builds clean; runs via `pnpm --filter @wn/client dev`.
- [x] **Ground** — self-seamless dirt + procedural per-cell detail (flat, no repeat, no seams).
- [x] **Object layer** — buildings render with N×N footprints, tall-sprite anchor, and
      back-to-front depth-sorted occlusion, via a sprites registry (`client/src/engine/ObjectLayer.ts`).
- [x] **Interaction** — select (inspect), place, and delete tools with per-cell hover validation;
      drag-pan, zoom-to-cursor with grid clamp; an animated 8-direction unit walks the grid.
- [x] **Builder QoL** — layouts persist to localStorage; reset / clear.
- [x] **Game-state & server** — authoritative `Settlement` model + building catalog + immutable
      placement rules in `shared` ([game-state.md](docs/MECHANICS/game-state.md)); a Fastify
      **server** owns the state and validates actions with those same rules (REST API; in-memory now).
- [ ] Next: wire the client to the server API; then **economy** ([docs/ECONOMY](docs/ECONOMY/README.md))
      → production sim → the timed raid.

## Name

"Wasteland Nations" is provisional. The name is pending a trademark check before launch — see
internal notes for fallbacks.

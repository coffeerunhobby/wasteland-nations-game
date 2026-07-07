# ADR-0001: Tech Stack & Core Architecture

**Status:** Proposed
**Date:** 2026-06-26
**Deciders:** the maintainer
**Related:** [01-improvements.md](../DESIGN/01-improvements.md) (design pillars)

---

## Context

Wasteland Nations is a post-apocalyptic **isometric social-RTS base-builder**. We are choosing
the language, client engine, server model, and persistence layer **before writing gameplay
code**.

The *shape* of this game drives the choices below — these are requirements, not guesses:

- **It is a persistent, mostly-asynchronous simulation**, not a real-time multiplayer session.
  Genre neighbours: Travian, OGame, Clash of Clans, Tribal Wars — and, for the logistics
  ambition, Factorio. Production, building, research, and convoys play out over **wall-clock
  time** while players are offline.
- **But combat is a real-time, interactive arena.** You manually deploy squads, a short
  **countdown** runs, units fight live, and the outcome yields loot / reputation / dropped
  parts. So the system is **async world + bounded real-time battles**, not one or the other.
- **It is UI-heavy — roughly 90% interface, 10% animation.** The screen is dominated by panels:
  store/build menu, quest journal, research trees, parts inventory, upgrade dialogs. The "world
  view" is a minority of the screen-time.
- **It is social and competitive:** friends, gifts, **request-parts / wish list**, leaderboards,
  async PvP raids on other players' bases.
- **It must be server-authoritative.** Resources, parts, reputation, and raid outcomes are
  contested; a thick client would be trivially cheatable.

**Constraints / forces:**
- Small team (effectively solo to start). Productivity, one-language maintenance, and
  hireability matter more than raw performance.
- **Web-first** is the game's native DNA. Zero-install reach; desktop/mobile as later ports.
- The #1 project risk is **building a magnificent platform and never shipping a fun core loop.**
  The architecture must support a vertical slice quickly, then grow.

---

## Decision

Adopt a **single-language (TypeScript) web-first stack** with a server-authoritative,
time-owning simulation backend and a relational data model:

| Layer | Choice |
|---|---|
| **Language (client + server + rules)** | **TypeScript** |
| **Client — application/UI** | **React** (menus, Store, inventory, research, chat, HUD) |
| **Client — world/animation** | **PixiJS** (WebGL 2D: map, units, buildings, battle arena) |
| **Client state** | **Zustand** (UI ↔ canvas bridge; canvas never re-renders React per frame) |
| **Server** | **Node.js + Fastify** (modular services: auth, economy, buildings, survivors, vehicles, convoys, combat, map, research, social) |
| **Shared rules** | **`packages/core`** — one TypeScript library of formulas/types (building, vehicle, combat, resources, crafting), imported **identically** by client and server |
| **Simulation model** | **Lazy, timestamp-based evaluation** for continuous state + **BullMQ** (Redis) jobs for discrete future events (convoy arrival, raid lands, shield expiry) |
| **Combat** | **Deterministic server-side simulation + client replay** (Clash-of-Clans model) |
| **Database** | **PostgreSQL** (relational; entities are rows, systems are stateless services) |
| **Cache / job broker** | **Redis** (sessions, hot reads, BullMQ backend) |
| **Auth** | JWT + OAuth |

Three corrections to the "obvious" version of this stack are load-bearing and are the real
content of this ADR:

1. **Combat is deterministic-sim + replay, not live sync.** (Why we avoid Colyseus.)
2. **The server simulates time lazily**, it does not tick every player's economy.
3. **Persistence is relational; we use entity/component *modelling*, not a live in-memory ECS.**

And one scope decision: **build a vertical slice before the platform.**

---

## Options Considered

### Client engine

#### Option A: TypeScript + React + PixiJS  ✅ chosen
| Dimension | Assessment |
|-----------|------------|
| Complexity | Med — Pixi is a renderer; we wire UI (React) + systems ourselves |
| Cost | Low — all open source |
| Web deploy | Excellent — the game's native target |
| Team familiarity | High — TypeScript is widely known and one language spans the whole stack |

**Pros:** Web-native; React is ideal for a 90%-UI game; shares the language *and code* with the
server; massive ecosystem.
**Cons:** Pixi gives no editor; we assemble world/UI architecture ourselves.

#### Option B: Godot / Unity (C#)
| Dimension | Assessment |
|-----------|------------|
| Complexity | Med — one editor-driven tool for everything |
| Cost | Low (Godot) / licensing concerns (Unity) |
| Web deploy | Weaker — heavy WASM/HTML5 download; native is the strength |
| Team familiarity | Lower; **loses client↔server code sharing** |

**Pros:** Editor, scene system, easy native mobile/desktop export, good isometric tilemaps.
**Cons:** Web export is heavy (the game's primary channel); you **rebuild** the shared-rules
benefit yourself; two languages if the server stays TS/Node.

#### Option C: Phaser or Cocos Creator (TypeScript)
**Pros:** Still TypeScript; more batteries-included than Pixi (Cocos even has an editor — and is
where many ex-Flash social studios actually migrated).
**Cons:** Phaser is opinionated toward arcade gameplay (we're UI-heavy); Cocos's editor is less
necessary once React owns the UI. Kept as **fallbacks** if hand-rolling on Pixi proves slow.

#### Engine fit for the tower-defense / battle-arena core

The "90% UI" framing above is about the *meta-game*; the **bounded battle is a real-time
tower-defense/RTS arena** (towers, waves, projectiles, HP bars, deaths), and it's fair to ask
whether a bare renderer is "good enough for modern gameplay" there. It is — and for a **social**
TD it's arguably the *better* choice than a batteries-included engine:

- **2D batched WebGL is the right tool for TD's entity density.** Towers + waves + projectiles are
  exactly what Pixi's sprite batching is built for (thousands of sprites at 60fps with pooling +
  culling + texture atlases). A 3D engine (Unity WebGL) buys nothing here and costs heavy download
  size on the game's primary channel.
- **The deterministic sim is the real engine, and it's a genre differentiator.** Gameplay lives in
  `packages/core`'s seeded, fixed-timestep, wall-clock-free battle sim; Pixi is *only a camera over
  it* (`BattleStage` renders from the shared sim — one code path, client and server agree). Most TDs
  can't replay or server-verify a battle; this stack gets **replay, spectate, revenge UX, and
  anti-cheat** for free. A framework's built-in game loop would *fight* this custom deterministic
  loop, not help it — the strongest reason to stay on plain Pixi rather than Phaser.
- **2D-iso is genre-native, not a compromise.** The aesthetic *is* the pitch (an iso base-builder in the classic social-strategy vein). The renderer never constrains gameplay depth — tower variety, upgrade trees,
  wave/AI design, synergies are **design**, not engine.
- **What it genuinely costs:** (1) Pixi ships no ECS/physics/scene/audio — we build systems
  ourselves (more upfront work, full control — the trade we took above). (2) The **8-direction
  sprite-atlas art pipeline is the real tax**; if art throughput bottlenecks, the escape hatch is
  **Spine/skeletal animation** (Pixi-supported) or fewer facings — swappable without touching the
  sim. (3) Web, not native — a PWA today, a Capacitor wrapper later if app-store presence is wanted.

**Net:** the engine choice does not limit "modern" TD gameplay; the only hard constraints are
2D-only (a fit for this genre) and DIY systems (bought back as control over the deterministic sim).

### Netcode / simulation model

#### Option A: Lazy timestamp simulation + job scheduler  ✅ chosen
Compute continuous state on read from `last_updated` + rates; schedule discrete events as jobs.
**Pros:** Scales to many offline players; "truck arrives 08:27 while you're logged out" works
naturally; cheap. **Cons:** All gameplay formulas must be closed-form / event-based; careful
clock handling.

#### Option B: Colyseus (authoritative real-time rooms)  ❌ rejected
**Pros:** Great real-time state sync. **Cons:** **Wrong tool for an async persistent world** —
it models live sessions; players would have to stay connected. Our only real-time need is the
bounded battle, which is better served by deterministic sim + replay (below).

#### Option C: Naive tick loop (simulate every base each tick)  ❌ rejected
**Cons:** Doesn't scale; wastes compute on idle bases; unnecessary given closed-form economy.

### Combat resolution

#### Option A: Deterministic server sim + client replay  ✅ chosen
Client submits the deployment plan; server runs a **deterministic, fixed-timestep, seeded-RNG**
battle and returns a replay + authoritative result. Same-engine (V8) both sides makes
determinism tractable; client can also pre-simulate for instant feedback, server is the source
of truth.
**Pros:** Cheat-resistant; fits the bounded timed-arena combat; replays enable spectating
and revenge UX. **Cons:** The combat sim must be strictly deterministic (no wall-clock, no
unseeded RNG, no nondeterministic iteration).

### Persistence / entity model

#### Option A: Relational Postgres + entity/component *modelling* + stateless systems  ✅ chosen
Entities are rows; systems load only what they need, compute, write back.
**Pros:** Durable, queryable, transactional (critical for contested resources/trades); no
hydrate/dehydrate of a world graph; fits lazy evaluation. **Cons:** Less "pure" than an ECS;
some component access is via joins.

#### Option B: Live in-memory ECS as the source of truth (Factorio/bevy style)  ❌ rejected for now
**Cons:** Designed for thousands of entities ticked per frame in RAM — not a DB-backed,
mostly-idle, async world. Pairing a grand "Entity Fabric" with Postgres-as-truth fights itself,
and a unified framework built before we know access patterns is the classic **over-engineering
trap**. We adopt component *thinking* without the in-memory ECS runtime.

---

## Trade-off Analysis

- **One language vs. best-tool-per-layer.** Picking TS everywhere is a deliberate trade: we give
  up Godot/Unity's editors and native-export ease to gain **client↔server code sharing** (write
  combat & cost formulas once) and **web-native delivery**. For a UI-heavy, server-authoritative
  social game maintained by a tiny team, that trade is strongly positive.
- **Deterministic-sim combat vs. live netcode.** We accept the discipline of a deterministic sim
  (the one genuinely hard engineering constraint) in exchange for **not** running real-time
  multiplayer infrastructure at all. Net reduction in operational complexity.
- **Relational vs. ECS.** We accept some join-heavy access in exchange for durability,
  transactions, and avoiding a bespoke framework. We can still model entities/components in the
  schema; we just don't run an in-memory ECS world.
- **Platform vs. slice.** The stack is capable of the full "persistent simulation platform"
  vision, but we explicitly **stage** it. Redis/BullMQ/PostGIS/marketplace/alliances/advanced NPC AI
  are deferred behind a playable core.

### Explicitly deferred (not in the first slice)
- **PostGIS** — the world is a node/territory map, not a continuous GIS surface; plain
  coordinates suffice until spatial queries actually hurt.
- **Marketplace, alliances, chat.**
- **Generative NPC behaviour for economy decisions** — use utility-AI / behaviour trees for bandit /
  merchant / faction actors (deterministic, cheap, balance-able). Reserve generative text for **flavour**:
  survivor personalities & dialogue, quest/faction voice — which serves the "every survivor has a
  story" pillar without putting a language model in the economic hot path.

---

## Consequences

**Becomes easier**
- One language across client, server, and shared rules → no duplicated formulas; a single
  developer can hold the whole stack.
- Web-first delivery maximizes zero-install reach for the target audience.
- Deterministic combat gives cheat-resistance, replays, and revenge/spectate UX for free.
- Lazy-time simulation scales to many offline players cheaply.

**Becomes harder**
- The combat/rules core must be **strictly deterministic** — fixed timestep, seeded RNG, no
  wall-clock inside the sim. This is the main engineering discipline cost.
- React ↔ Pixi must stay decoupled: the canvas is **one** React component; they communicate via
  the Zustand store / an event bus; React must **never** re-render on the game tick.
- Closed-form economy math is more upfront design than a naive tick loop.

**To revisit later**
- Native mobile/desktop packaging (Capacitor / Tauri) once web is proven.
- PostGIS when the map grows to need real spatial queries (roads, territories, convoy routing).
- Whether any subsystem genuinely benefits from a dedicated service in Go/Rust (only if a
  profiled hot path demands it — not preemptively).

---

## Action Items — Vertical Slice First

The slice exists to prove the **salvage → build → timed raid** loop is fun. Everything else waits.

1. [ ] Stand up the monorepo: `packages/core` (shared rules), `apps/client` (React+Pixi),
       `apps/server` (Fastify), shared TS config.
2. [ ] **Salvage loop:** object → parts (car battery, rope, sheet metal, …) → build/upgrade,
       via the parts-inventory model.
3. [ ] **Base building:** a handful of buildings with real costs/caps and the two-click
       place→confirm model; lazy timestamp-based production (harvest ~50/cycle baseline).
4. [ ] **One deterministic raid:** deploy squads, short timed arena vs. a **bot base**,
       server-simulated, returns result + replay; loot drops parts/resources; reputation moves.
5. [ ] Postgres schema for the slice's entities; Fastify endpoints; JWT auth.
6. [ ] **Playtest the loop.** Only after it's fun: add scheduler-driven convoys, social
       (Request Parts), leaderboards, then the broader platform.

> North star: a *living persistent world* (factions, trade, logistics-driven production per the
> Factorio-style pillar) — but earned incrementally on top of a core loop proven to be fun.

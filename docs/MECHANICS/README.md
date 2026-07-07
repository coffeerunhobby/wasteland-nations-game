# MECHANICS — specs

Forward specs for the game's core systems. **Status:** scaffolding — to be filled per system.
Salvage is first (the vertical slice's heart, see
[ADR-0001](../ADR/0001-tech-stack-and-architecture.md)).

Specs:
- `isometric-rendering.md` — ✅ **written.** Engine contract: 2:1 projection, sprite anchor,
  back-to-front depth sort, N×N footprints, tall-sprite handling. Answers "how do tall buildings
  and render order work."
- `game-state.md` — ✅ **written.** Settlement model + server authority (the `@wn/shared` rules
  library + Fastify endpoints).
- `persistence.md` — ✅ **written.** Client localStorage save/load: what's persisted, the
  load-invariant rule, and a documented bug (the vanishing OASIS well + its fix).
- `progression.md` — ✅ **written.** The XP ⇄ level curve (`xpForLevel`/`levelForXp`): exponential
  closed-form `a·r^L`, kept exact in the rules, rounded only at the interface.
- `unit-sprites.md` — ✅ **written.** 8-direction unit-sprite production system: the live atlas
  contract (4096×1024, 128px cells, octant rows) + the rig→render→pack→validate pipeline. Why
  image-gen alone won't do it; the facing convention that lets `FACING_OFFSET` drop to 0.
- `combat.md` — ✅ **written.** Deterministic timed-arena raid + replay: the frozen
  `{seed, defenderSnapshot, commands[]}` triple, 20 Hz / 5:00 (6000 ticks) sim loop, reputation
  scoring (not stars), loot-on-destroy, passive defender + replay, determinism guardrails, and the
  tutorial offense beat. Unit numbers live in [`units.ts`](../../shared/src/game/units.ts).
- `ai-attacker-brain.md` — ✅ **written (spec).** ✨ OURS. An evolved neural *commander* that plays
  the attacker in the combat sim (when/where/how-many to deploy — not per-unit). Neuroevolution over a
  *distribution* of bases (generalises), shipped as a tiny transcendental-free float-weight class that
  runs server-side deterministically → generates believable raider attacks + doubles as a balance tool.

Planned specs:
- `salvage.md` — object → parts → product chain; parts inventory (car battery, rope, energy
  cell, water filter, wood plank, sheet metal) + in-combat dropped parts. See
  [DESIGN pillar 5](../DESIGN/01-improvements.md).
- `building.md` — two-click place→confirm, well/road connectivity, tier upgrades, MOVE/UPGRADE/
  RECYCLE, caps.
- `survivors.md` — ✅ **drafted.** Population from housing, the colonist labour pool, wandering
  survivors, and the (planned) job queue. Increment 1 (population + wandering + HUD) is implemented.
- `vehicles.md` — planned (the other big new pillar).

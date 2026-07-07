# Changelog

All notable progress on **Wasteland Nations**. Newest first.

## [Unreleased]

### 2026-06-30 — UI shell, tutorial flow, fog, worker economy & wasteland layout
- **Command panel** (bottom-left, docked frame): tab row + a social slot row (NEED A BATTERY +
  invite slots); the Build tab opens the build menu. Toolbar reduced to admin-only. Build-menu
  thumbnails sit on the advisor-bubble tile.
- **Advisor dialog** — cinematic dim backdrop while an advisor is on screen (blocks the board until
  OK), NPC slide-up animation, bubble edge-anchored to the NPC, mobile fitting.
- **Tutorial guide arrow** — phased blue arrow: **Build tab → store tab → building card**, hides
  during placement, then points at the finished job's **✓ collect tag**, clearing on completion.
- **Fog of war** — reworked to a **grid-relative 2:1 ellipse** (round but in the iso's own
  proportion), measured in grid cells; ground/objects/units/decals share the tint.
- **Worker economy** — job progress bars start visible at **10%** and only advance once a worker
  reaches the site. **Engine-general worker gate** (`requireIdle`) pops a *NEED MORE COLONISTS*
  warning modal (shared window frame + primary button) when **build / restore-repair / scavenge**
  lack free colonists. **Scavenge requires a crew of ≥5** colonists per rubble pile
  (`MIN_SCAVENGE_COLONISTS`); bigger landmarks cost more.
- **Controls** — **right-click / Escape** returns to the select cursor (cancel a tool, close a
  popup); placing a building auto-returns to select.
- **Road-connected building** — a building only places when its footprint touches the road network
  (the well's auto-laid ring seeds it); the placement highlight goes red otherwise. The network grows
  outward as roads are laid. Plus an admin **Mark** tool (coordinate grid + click-to-list cells).
- **Auto-frame the lone spot** — entering a building's placement mode when exactly one legal spot
  exists glides+zooms the camera to it (e.g. the funnelled SW tower spot). General, not hardcoded.
- **Progression** — `shared` **XP↔level curve** (`xpForLevel` / `levelForXp`): exact closed-form
  internally, rounded only for display.
- **Polish & fixes** — info panel raised higher over its building; bottom-left & bottom-right HUD
  widgets aligned as a matched pair; collect tags / gain text dropped **below the HUD chrome**
  (z-index) so menus always cover them; faster tier-0 well restore (12s → 8s); **Radio
  Transmitter** building.
- **Deploy** — dev environment live on bare metal behind the Cloudflare Tunnel (example.com):
  `dev` branch → GitHub → docker-compose (Caddy serving the Vite build) → tunnel.
- Docs: `progression.md` (new), `isometric-rendering.md` (fog), `survivors.md` (worker gate,
  scavenge crew floor, controls).

### Architecture & docs
- Adopted **docs-as-source-of-truth**: `/docs` specifies mechanics; `client/ server/ shared/`
  implement them.
- **ADR-0001** — TypeScript web-first stack (React + PixiJS / Node + Fastify / Postgres + Redis),
  deterministic combat simulation, lazy-time (timestamp-based) server simulation.
- **ADR-0002** — local dev & containerization (Node 24, pnpm workspaces, Postgres 17, Redis 7,
  docker-compose for datastores).

### Engine — rendering
- `shared` isometric projection core (128×64 diamond, grid↔screen, depth key).
- React + Pixi v8 client renders the isometric grid; single React↔Pixi boundary.
- **Ground** — self-seamless dirt with procedural per-cell detail (flat, no repeat, no seams).
- **Roads** — overlay layer drawn on the ground (two straight orientations).
- **Object layer** — N×N footprints, tall-sprite anchor, back-to-front depth-sorted occlusion,
  driven by a **sprites registry** (rubble, dwelling 2×2, small farm 2×2, well 4×4,
  town hall 4×4).
- **Units** — animated 8-direction walk rig (continuous movement, facing snapped to 8 directions).

### Engine — interaction & builder
- Tool palette: **select** (inspect via info panel), **place** (buildings/roads), **delete**.
- Per-cell hover validation (free vs. blocked, marking only the actually-blocked cells).
- Drag to pan, **zoom-to-cursor**, camera clamped to the grid.
- **Builder QoL** — layouts persist to `localStorage` (auto save/load); **Reset** and **Clear**.

### Server & shared game-state
- **Shared model** (`@wn/shared` `game/`) — authoritative `Settlement` (grid + buildings + roads),
  a **building catalog** (footprint + per-tier `{name, maxHealth}`, the single source for client
  render + server rules), and pure **immutable** rules (`canPlaceBuilding`/`canPlaceRoad`/
  `buildingAt`/`placeBuilding`/`placeRoad`/`removeAt`). Same code validates on both sides.
- **Building properties** — `PlacedBuilding` carries `tier` + `health`; buildings can have multiple
  tiers (well: *Well of Hope* T1 → *Spring of Life* T2). Server stamps tier 1 + max health on place;
  the client info panel shows tier + health.
- **Upgrade / damage / repair** — pure rules in shared (`upgradeBuilding`/`damageBuilding`/
  `repairBuilding`) + matching server `/actions`. Client: Upgrade action (swaps sprite, refills
  health, hidden at max tier), health bars over damaged buildings, and repair/damage hooks (test
  buttons until combat drives damage).
- **Server** (`@wn/server`, Fastify) — server-authoritative state with `GET /api/settlement`,
  `POST /api/settlement/actions` (place/remove, validated by the shared rules → new state or `400`),
  `POST /api/settlement/reset`, `GET /api/health`. In-memory for now (Postgres per ADR-0001 later).
  Spec: `docs/MECHANICS/game-state.md`.

### Art
- Building sprites cut/fit to footprint via an offline ImageMagick pipeline (despill, trim, place,
  footprint-overlay check). Town hall, simple dwelling, small farm, rubble, two road tiles installed.

### Next
- Wire the client to the server (load/apply via the API) so the shared model is the single source.
- Economy: resources, build costs, the salvage loop, then production sim and the timed raid.

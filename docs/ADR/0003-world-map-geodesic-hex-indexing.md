# ADR-0003: World Map — Geodesic Hex Indexing

**Status:** Proposed
**Date:** 2026-07-01
**Deciders:** the maintainer
**Related:** [ADR-0001](0001-tech-stack-and-architecture.md) (server-authoritative sim),
[01-improvements.md](../DESIGN/01-improvements.md) (design pillars). Diagram:
[world-map-geodesic-numbering.svg](../DESIGN/world-map-geodesic-numbering.svg).

---

## Context

Wasteland Nations needs a **world/map system** that can start *small* at launch and **scale
arbitrarily** as population grows — **without ever reshuffling the world under existing players**.
Requirements that drive the model:

- **Persistent, addressable world.** Every base / NPC camp / encounter / faction territory needs a
  **stable ID** stored in the DB (server-authoritative, ADR-0001). Expansion must not change anyone's
  address, or old references (raids, alliances, quests, matchmaking) break.
- **Grows on demand.** At launch the world is a handful of regions. As players arrive we want to
  **add resolution**, not resize the map: a coarse cell quietly *resolves* into finer children.
- **"Nearby" queries.** Matchmaking, raid range, region maps, and territory need cheap neighbour /
  ring / distance lookups ("all bases within 3 cells").
- **A globe is on-theme.** A rotatable planet ("earthlike wasteland") reads better than a flat plane,
  and gives a natural fiction for expansion (surveying/scouting new sectors).

**The catch (must be designed in, not discovered later):** a sphere **cannot** be tiled by hexagons
alone. Any spherical hex world has **exactly 12 pentagon cells** (soccer-ball / geodesic-dome
topology). Most players never notice them, but the simulation must know they exist — neighbour math
degenerates at the 12 pentagons.

---

## Decision

**Adopt a geodesic, hierarchical hex index (H3-style) as the world's source of truth. The index is
the world; every visual (globe, flat region map, local tactical iso view) is just a camera over it.**

Concretely:

1. **Aperture-7 hex hierarchy.** Each cell subdivides into **7 children**; capacity grows
   `cells = baseCells · 7^resolution`. This is exactly the owner's "each hex → 7 hexes" model, and it
   is precisely what **H3** provides (aperture-7, 16 resolutions).
2. **Stable hierarchical addresses.** An entity's location is a **cell ID**, not an (x,y):
   ```
   world : earthlike-01
   region: 8f23a          (resolution R)
   child : 8f23a → 8f23a's center child at R+1
   ```
   The parent⇄child relationship is deterministic and permanent (`cellToParent`,
   `cellToCenterChild`), so refining resolution **never moves anyone**.
3. **Expansion = refinement, not resize.** When the world "grows", a coarse cell **A** resolves into
   `A/0..A/6`. The incumbent player stays at **A's center child**; nearby entities map deterministically
   into `A/1..A/6`. Nobody is teleported — the sim just gained a resolution level. See the diagram.
4. **12 pentagons are acknowledged and hidden.** They are placed in **ocean / dead-zone / deep
   wasteland** geography so no player base sits on one, and neighbour code handles the pentagon
   degeneracy (5 neighbours, a missing child) via the library's built-ins.
5. **Library, not custom sphere math.** Use **`h3-js`** (Uber H3, MIT, browser + Node) rather than
   inventing icosahedral math. We store H3 cell IDs; we render our own art.

---

## The model

**Resolution → game scale** (H3 has 16 res; we use a slice, tunable):

| Res (relative) | Meaning in-game | Rough analogy |
|---|---|---|
| 0 | continents / mega-regions | H3 base cells (122) |
| 1 | launch-world regions | first playable shards |
| 2 | populated region splits | as a region fills, it resolves |
| 3 | dense player neighbourhoods | matchmaking pools |
| 4 | encounter / POI / base placement | the tile a base "sits on" |

Deeper resolutions are always available; we only *reveal* them as needed.

**Address = the truth; view = a camera.** The server never renders a globe — it stores cell IDs and
answers queries. The client can show:
- a **rotating globe** (cells textured onto a sphere) for the strategic map,
- a **flat region map** (the current isometric `RegionMap`) for a zoomed-in area,
- the **local tactical iso** (the existing `IsoStage` / battle) for a single base,

all pointing at the same indexed cells. Switching views is a camera change, not a data change.

**Query toolkit (H3 v4 names we'll lean on):**
`latLngToCell` / `cellToLatLng` / `cellToBoundary` (place ↔ cell ↔ polygon) ·
`cellToParent` / `cellToChildren` / `cellToCenterChild` (the hierarchy) ·
`gridDisk(cell, k)` (rings = "within k cells") · `gridDistance(a, b)` (matchmaking distance) ·
`getResolution` · `isPentagon` (the 12 special cells).

**Cross-resolution rules (design):**
- **Parent membership is permanent.** A player who lives in a res-2 child still belongs to its res-1
  parent region for older systems (alliances, leaderboards, faction control) — you resolve *down*
  for detail, *up* for grouping.
- **"Nearby" spans levels.** Distance/matchmaking is computed at a **common resolution** (lift both
  cells to `min(resA, resB)` via `cellToParent`, then `gridDistance`), so a res-2 base and a res-4
  base still have a well-defined proximity.

---

## Fog of scale (presentation)

The single most important UX rule: **players must never perceive "the world changed."** Expansion is
dressed as *diegetic discovery*, never as a resize:

- "Radio survey resolution improved — new **sectors** charted."
- "Scouts mapped the **deep wasteland**; nearby territory resolved into finer holdings."
- "Long-range comms extended your **known region**."

Mechanically it's `cellToChildren`; narratively it's the wasteland slowly coming into focus — very
on-theme, and it turns a scaling necessity into content.

**Region-map presentation (owner reference, 2026-07-02):** the flat region map SHOWS the hexes — a
board of **named terrain tiles** (Desert, Sand Dunes, Rock Desert, Arid Steppe, Wasteland, Craters,
Salt Flats, Scorched Plains, Ash Plains, Badlands + rare landmarks: Toxic Bogs, Destroyed City,
Abandoned Town) with entities/POIs sitting on top. Terrain is **derived, not stored**: a
deterministic weighted hash of the cell id (`cellTerrain` in `world.ts`), so every machine agrees
forever and expansion just reveals more board. Placeholder tint-hexes render today; refined
per-biome tile art is queued (requests/TODO.md).

**Panning model (SHIPPED 2026-07-02 — the walled survey chart):** the region map is **one fixed
CHART per session** — a single origin cell (home, or the recenter target) whose local-IJ frame lays
out every visible cell on the ideal lattice; panning is pure pixel arithmetic within it (0px
deviation, exactly reversible, entities rigid) with a **solid wall at 20 cells** (≈7 screens) — the
edge of *surveyed territory*, diegetic per fog-of-scale above. Simple, flawless in feel, and the
owner's pick after testing the alternative:

**A fully working ROUND-PLANET flat map exists and is PARKED** in
[`docs/DESIGN/region-map-globe-panning-parked.md`](../DESIGN/region-map-globe-panning-parked.md)
("design #6": north-up geo camera + fixed chart + re-survey every ~8 cells; verified 0px panning,
closing round trips, blind circumnavigation → home). It was parked because the periodic re-survey
settle ("fog/glide every 8 tiles") felt wrong for a territory board; it is the right starting point
if global flat-map travel is ever wanted — likely alongside the globe view instead.

Failure catalogue (don't retry): #1 geo camera + per-anchor IJ layout — jitter ~5 screens out;
#2 per-hop lattice walking — path-dependent (IJ frames rotate across icosahedron faces; `k` then
`−k` does not return); #3 rolling re-charted origins mid-pan — content jumps at every re-chart;
#4 projected-position slot snapping — boundary cells flip slots (entities jump a tile); #5 routing
PAN through the lattice angle — the frame spun −38°→+89° over one 12-drag trip, loops can never
close. A globally seamless flat hex chart of a sphere is impossible; #6 quarantines the impossibility
into rare, explicit, veiled re-survey moments.

**ROOT-CAUSE POSTSCRIPT (found last, explains much of the above):** H3's local-IJ **j-axis sits at
−120° from i** (the ijk cube convention), not the +60° of textbook axial hex coords. A +60° mapping
still renders a perfectly consistent-LOOKING board (any linear map of the integers tiles cleanly),
so the bug was invisible locally — but it scrambled the lattice↔geography correspondence, which
poisoned every mechanism that touched real positions (anchor walks, hop compensation, chart drift:
the camera's own cell drew 320px off-centre after ONE cell of travel; ~12px after the fix). When
hex-lattice math misbehaves inexplicably, **check the j-axis convention first.**

---

## Consequences

**Positive**
- **Infinite, cheap scaling.** `7^level` capacity; add resolution on demand, never migrate data.
- **Stable identity forever.** Cell IDs are permanent DB keys; expansion can't reshuffle the world.
- **Proven math.** H3 gives neighbours/rings/distance/hierarchy + pentagon handling for free — we
  don't debug icosahedral edge cases.
- **View-agnostic.** Globe, region map, and tactical view are all cameras over one index; we can ship
  the flat views first and add the globe later with zero model change.
- **Matchmaking/territory fall out naturally** from ring + distance + parent queries.

**Negative / costs**
- **New dependency** (`h3-js`) in `@wn/shared` (or server-only). ~small, MIT, well-maintained.
- **Pentagons are real.** Code paths must not assume 6 neighbours or 7 children everywhere; we hide
  them geographically and lean on `isPentagon`.
- **H3 hierarchy is geometrically approximate.** A hexagon's 7 children don't perfectly partition its
  area (hexagons don't subdivide cleanly). This is invisible for a game of *logical* cells — the
  **parent/child relationship is exact and stable**, only the drawn boundaries are approximate — but
  we must treat cells as **logical regions**, not survey-grade polygons.
- **Globe rendering** is more work than a flat map (deferred; the index doesn't need it).

---

## Alternatives considered

- **Flat infinite hex grid, aperture-7 (no sphere).** Simpler — **no pentagons**, no globe wraparound.
  Gives all the hierarchy/scaling benefits. *Rejected as the primary model only because the owner wants
  a true globe;* kept as the **fallback** if the globe proves to be merely cosmetic (then the sphere is
  a texture trick and the index stays flat).
- **Square grid + quadtree (aperture-4).** Easiest math, but square adjacency is worse for
  range/territory (diagonal ambiguity) and looks less organic. Rejected.
- **Custom icosahedral hex from scratch.** Full control, but re-deriving H3's pentagon/neighbour math
  is weeks of subtle bugs for no gain. Rejected (the prior-art recommendation stands).
- **Voronoi/organic regions.** Pretty, but no clean hierarchy or stable subdivision → breaks the
  "refine without reshuffle" requirement. Rejected.

---

## Data model & backend (DB-agnostic)

**All H3 math lives in the APPLICATION layer** (`h3-js`, Node + browser); the database is a plain,
portable store. We deliberately **do NOT use the `h3-pg` Postgres extension** — managed Postgres (Azure
Database for PostgreSQL, AWS RDS, Cloud SQL) only permit a curated extension allowlist, so a C extension
would pin us to self-hosting forever. **No PostGIS either:** H3 replaces geometric spatial queries with
discrete cell-set membership. Net: the store is portable to *any* Postgres (managed or not) — in
principle any row store — behind a repository boundary.

- **Cell IDs are `BIGINT`.** An H3 index is a 64-bit int with the top bit reserved `0`, so every cell fits
  a **signed** BIGINT and stays positive. Convert with `cellToBigInt` / `bigIntToCell` in `@wn/shared`
  (`BigInt('0x'+cell)` / `id.toString(16)`). **Never** route a cell through a JS `number` (2^53 precision
  loss). node-postgres returns BIGINT as a decimal string → `bigIntToCell(BigInt(row.cell))`.
- **Sparse.** One row per **entity** (base/camp/POI), tagged with its cell. Empty cells cost nothing —
  table size = *entity* count, not cell count. Deep resolutions are free.
- **Denormalized parents** (`parent_r1`, `parent_r2`, … as BIGINT via `cellToParent`) give O(1) region
  grouping (leaderboards/alliances/faction) *and* coarse spatial buckets — and never change under a
  player (expansion refines *down*; parents are stable).
- **Query patterns (plain SQL, no extension):**
  - nearby → `cellsWithin(home, k)` in the app → `WHERE cell = ANY($1::bigint[])` (small `k` = tiny set),
  - region → `WHERE parent_r2 = $1`,
  - distance/matchmaking → computed in the app (`cellDistance`).
- **Schema sketch:** `entity(id bigserial, owner_id bigint, cell bigint, parent_r2 bigint, parent_r1 bigint, …)`
  with indexes on `cell` and `parent_r2`.

---

## Open questions

- **Sphere vs flat:** commit to the true globe (H3, 12 pentagons) or a flat aperture-7 grid with a
  cosmetic globe skin? (Leaning H3 per the owner; revisit before the grid is load-bearing.)
- **Which resolution slice** maps to launch (base cells too coarse at res 0; pick the launch *site* res —
  res 4–6 gives 288K–14M possible sites).
- **Encounter placement** determinism (seed → which child cell a POI/base lands in).

*Resolved:* cell IDs stored as **`BIGINT`**; **all H3 in the app layer — no `h3-pg` / no PostGIS** — so
the DB is portable to Azure / RDS / any Postgres (owner decision, may move off self-hosted PG).
`h3-js` lives in **`@wn/shared`** (isomorphic — client map views *and* server both use it). See
"Data model & backend".

---

## Build increments

1. **Index module** (`@wn/shared`): ✅ **DONE** — `world.ts` wraps `h3-js` behind the `WorldCell` API
   (parent/child/centerChild, ring/distance, isPentagon + the 12 pentagons, local-IJ flat projection,
   `BIGINT` mapping). Verified headless. The flat **region map** (increment #3) is already prototyped on it.
2. **Prototype visual globe** (2–4 days): cells textured on a rotating sphere, click a cell → drill in.
   Read-only, proves the camera-over-index idea.
3. **Usable hierarchical grid** (1–2 weeks): stable cell IDs on entities; region map + tactical view as
   cameras; "resolve region" (expansion) flow behind the survey fiction.
4. **World sim** (3–6 weeks): matchmaking/raid-range via ring+distance, faction territory via parent
   membership, encounter placement, persistence.
5. **Polish:** globe art, transitions between camera scales, the survey/discovery UX.

The **index is the truth**; everything visual is a camera we can build incrementally on top.

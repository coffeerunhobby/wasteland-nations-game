# Rubble — the wasteland field

Status: ✨ OURS (slice). The map doesn't start empty — the colony is **carved out of rubble**. Before
you build, the ground is buried under debris you clear (salvage when the economy lands; the
`scavenge-rubble` quest already exists). Grounds the "dig your settlement out of the ruins" feel.

## Catalog (`client/src/engine/rubble.ts`)

A **weighted array of kinds** — each kind is a sprite, its footprint, and how many to scatter:

```ts
interface RubbleKind { key: string; n: number; count: number }
const RUBBLE_FIELD: RubbleKind[] = [
  { key: 'rubble-01', n: 1, count: 26 },   // 1×1 debris tiles …
  { key: 'rubble-06', n: 1, count: 1  },   // the cistern/"tank" — rare landmark
  // { key: 'rubble-bld-2x2', n: 2, count: 12 },  // destroyed buildings — art pending
];
```

`count` is the single knob for field density. Mixed footprints are supported: **1×1** debris tiles
(`tile-rubble-01..07`, 128×96 — `06` is the cistern/tank) and **1×1 machinery wreckage**
(`tile-machinery-01..04` — gears/motors/scrap, scavenged as **"Machinery"**, 1 colonist / 20s,
future: yields Mechanical), plus **2×2 / 3×3 / 4×4** destroyed buildings as that art arrives
(stubbed in the catalog + queued in [`requests/TODO.md`](../../requests/TODO.md)).

**The wrecked car (`rubble-car-01`, 2×2, scavenged as "Wrecked Car", 1 colonist / 1:00)** is a
**landmark, not field fill**: its `RUBBLE_FIELD` entry has `count: 0` (so the random scatter never
places it) and exactly **one** is dropped **deterministically ~4 tiles screen-west of the well**
(`CAR_CELL` in `IsoStage.fillRubble`), *before* the scatter runs so the field routes around it. It's
earmarked as a **quest piece** (a future quest will hook its scavenge).

## Scatter (`scatterRubble(cols, rows, blocked, seed)`)

Deterministic fill (mulberry32 PRNG — same seed ⇒ same wasteland every load; no `Math.random`).
Places **larger footprints first** (harder to fit), then 1×1 to backfill. Keeps every footprint in
bounds, non-overlapping, and clear of `blocked` cells (e.g. the OASIS well + a margin). Returns plain
sprite `WorldObject`s to push into the object layer.

Each piece is a normal sprite object → it occupies its footprint cells and is **clearable**.

## The Skyline (✨ OURS — owner art direction, 2026-07-03)

The canonical starting camp is **claustrophobic**: a ring of burnt-out multi-storey shells walls the
horizon in, and you dig your colony out of their shadow. We reproduce that with **THE SKYLINE** —
2×2 ruined-building shells crowding the map's **outer band**, on both map kinds:

- **Generator:** `generateSkyline(seed, cols, rows, blocked, cx, cy, innerR, density, anchors, margin)`
  in `@wn/shared` (battle.ts). Row-major over every 2×2 anchor whose block centre sits ≥ `innerR` cells
  from the lens centre; free anchors roll against `density` (0.45) from one seeded mulberry32 stream —
  fully deterministic. Shells claim their footprints; the 1×1 debris scatter backfills around them.
- **CITY STREETS rule** (owner, 2026-07-03): every shell keeps **≥1 clear cell** between its footprint
  and any other shell or blocked structure (checked footprint + ring; only the footprint is claimed, so
  neighbouring shells share a street). The gaps read as the dead city's street grid instead of a solid
  tower wall. Applies to the 4×4 anchor too.
- **THE DEAD CITY (the fog surround):** the skyline doesn't stop at the play grid — `margin` extends
  the scan past it, populating the unbuildable fogged dirt. **Raider camps** bake it into the stored
  artifact (`RAIDER_CITY_MARGIN` = 12 — every client renders the same city). The **home town** derives
  it at render time instead (`IsoStage.cityDecor()`: fixed seed + the current in-grid footprints as
  `blocked`, filtered to fully-out-of-grid placements) — pure backdrop, never saved, unclickable,
  invisible to occupancy/pathing, and old saves get the surround for free. It rides in the same
  object-layer build so the painter's sort occludes correctly across the grid edge.
- **The floor — no bare tile out there** (owner, 2026-07-03): every out-of-grid cell in the margin
  that isn't under a shell carries a 1×1 debris identity — **100% coverage, no density roll** (~10%
  machinery, rest common rubble; the cistern landmark is skipped). Bare dirt in the surround reads as
  a hole in the world; the in-grid field keeps its 42% because its bare patches are deploy/build
  space, not backdrop. `FOG_MARGIN` (12) matches the city margin on both stages, so dirt, floor and
  towers end together — past them the dark page background reads as fog.
- **Home town** (`IsoStage.fillRubble`): fixed seed (same as the scatter — every player's tutorial
  map is identical), `innerR = TOWN_SKYLINE_R (10.5)` from the well centre — the shells rise right at
  THE CLEARING's tier-1 rim, silhouetted against the fog. They are **real scavengeable rubble**
  (`RUBBLE_FIELD` entries: 8 colonists / 2:00, n²=4× salvage) — clearing the skyline IS reclaiming
  the city, and the field opens as the fog recedes with the Town Hall.
- **Generated raider bases** (`generateBaseRubble`): seeded by the **worldSeed**, `innerR = 8.5` from
  the camp centre — stored with the base as one artifact (layout + drops + rubble), so the future
  Postgres backend generates it server-side once and every client renders it identically. In battle
  the shells are cosmetic to the sim but **block squad deployment** on their whole footprint.
- **The anchor:** each raider camp's skyline also seeds **one 4×4 dead tower** (`SKYLINE_ANCHOR` =
  `building-rubble-4x4`, the gutted 3-storey frame) — the focal silhouette the low 2×2 shells hang
  off, picked uniformly among every legal band spot so different worlds hang their skyline off a
  different corner. Placed before the 2×2s (hardest to fit); a map with no legal 4×4 spot just goes
  anchorless. (The home town skips the anchor param — its scatter already places two 4×4 ruins.)

**Art:** the **high-rise ruin set** (`building-highrise-ruin-2x2-a..d`, 256×448 — delivered
2026-07-03): four tall dead towers with distinct silhouettes (intact frame / sheared slab / charred
grid / leaning, pancaked top). Town skyline pieces are heavier to clear than the squat wrecks
(10 colonists / 3:00). The squat battle-wreck set (`building-rubble-2x2-a..d`) stood in before the
towers landed and stays in the catalog for maps saved that week; its day job remains battle
death-rubble.

## Scavenging (the windowlet)

Click a rubble piece → a **scavenge windowlet** anchors above it (a 9-slice `.wn-window` frame; see
below) showing **Population** (colonist cost) · **Time** · the **salvage yield** (resource icons) · a
**SCAVENGE** button.

**Water-line rule** (owner, 2026-07-03): crews only work **inside the water lines** — a piece outside
every well's range shows *"Out of water range — extend your wells"* instead of the button (same gate
pattern as the tier-0 storage lock, enforced engine-side too). Building already had this rule;
scavenging now matches, so **reclaiming the far field means pushing aux wells outward first** — one
doctrine: water is reach, for light (fog), ground (building) and labour (scavenge) alike. SCAVENGE starts a timed **scavenge job** (reuses the wall-clock `obj.work` system
— authoritative `start`/`end`), the window flips to a live countdown, and on completion the rubble is
**removed** and its **salvage payout is granted** (clamped to storage capacity). Cost is per-kind in
the catalog: 1×1 debris = **1 colonist / 10s**; the cistern/"tank" (`rubble-06`) = **1 colonist /
1:00**. `scavengeCost(key)` looks it up.

### Salvage payout — `scavengeYield(key, gx, gy)`
Clearing a piece grants resources, so **salvage → build** is a real loop. Per the reference,
the payout is **RNG, not per-kind**: every scavenge drops **a little of all three** (biological / mineral
/ mechanical), each rolled **independently in ≈[1,8]** for a 1×1 piece (observed deltas: `+8/+7/+7`,
`+1/+2/+2`, …). Bigger footprints scale by **area (n²)**, so a 2×2 landmark (car/church) pays ~4×.

The roll is **seeded by the piece's cell** (a stateless hash, not `Math.random`) — random-looking across
the field but **reproducible** (same map → same yields), keeping the sim replayable for balance work.
Payout is **clamped to storage capacity** and **gated on storage existing at all**: a Tier-0 ruined well
provides 0 storage, so scavenging is blocked (`SCAVENGE` replaced by *"Repair the well to store salvage"*)
until the well is restored to Tier 1. Both completion paths pay out — finishing live *or* while the tab
was closed. (`SALVAGE_MIN`/`SALVAGE_MAX` in `rubble.ts` are the tuning knobs.)

## Window system (9-slice)

UI windows use a single frame PNG via CSS **`border-image`** (nine-patch): `box.png` → trimmed
`window-frame.png` and `window-panel.png` (frame + dark body flood-filled into the interior, corner
chamfer left transparent). `.wn-window` (`border-image: url('/ui/window-panel.png') 46 fill`) is the
reusable class — used by the scavenge popup and the advisor dialog (white body text, gold
`.wn-window-title`). Corners stay crisp and the chamfer transparent at any window size.

## Status / next

- ✅ Tiles installed + registered, catalog + scatter implemented, wired into `fillRubble` at game
  start (landmarks → skyline → scatter → hand-placed ring). Scavenge jobs + salvage payouts live.
- ✅ THE SKYLINE ringing both map kinds — the delivered high-rise ruin set (the squat wreck set stood in as placeholder).
- ⏳ 3×3 / 4×4 destroyed-building rubble stubs await art.

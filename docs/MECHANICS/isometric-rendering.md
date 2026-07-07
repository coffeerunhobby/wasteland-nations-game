# Isometric Rendering & Depth (client engine spec)

**Status:** Draft. Implemented by `client/` (PixiJS). Pairs with the **GLOBAL ART SPEC** in
[`../../requests/TODO.md`](../../requests/TODO.md) (sprite-side contract) — this is the engine-side
contract. Same numbers must hold on both sides.

## Projection — 2:1 dimetric

Constants: `TILE_W = 128`, `TILE_H = 64` (`HALF_W = 64`, `HALF_H = 32`).

World grid cell `(gx, gy)` → screen position of the **tile center**:

```
screenX = (gx - gy) * HALF_W        // 64
screenY = (gx + gy) * HALF_H        // 32
```

(Add a world origin/camera offset; multiply by zoom.)

## Anchor — sprite → world (why "headroom" is automatic)

Every sprite's **pivot = the center of its footprint diamond** =
`(canvasW / 2, canvasH − N*HALF_H)` for an **N×N** footprint (N=1 → `canvasH − 32`).

The engine places the sprite so its **pivot lands on the tile center** (`screenX,screenY` above).
The footprint occupies the **bottom `N*64` px band**; the sprite extends **upward** for height.

> Consequence: tall objects need **no engine change** — just a **taller canvas**. The footprint
> stays pinned; the extra pixels render above and to the rear. "Headroom above 128×64" is the
> normal case for anything that isn't flat ground.

Per-asset canvas heights are free (keep ≤ ~2048 px for texture sanity). Examples: ground `128×64`,
dwelling `128×112`, well `128×128`, **tower `128×192`**, Town Hall (2×2) `256×256`, a shrub `64×96`.

## Footprints & multi-tile objects

- An object occupies **N×N cells**; it **blocks placement/pathing** on all of them.
- Its **depth/sort key = the front-most cell**: `max(gx + gy)` over the footprint cells (the cell
  nearest the camera / lowest on screen). This guarantees it draws after everything behind its
  whole base.
- It is still **one sprite** (see "Stitching" below).

## Depth sorting — painter's algorithm (back to front)

Every frame, collect all drawables (ground tiles, props, buildings, units, FX) and **draw
back-to-front**:

```
depth      = gx + gy                  // larger = more "front" (drawn later, on top)
layerRank  = ground(0) < decal(1) < object(2) < unit(3) < fx(4)
sortKey    = [depth, layerRank, gx, stableId]   // compare in order
```

Draw in ascending `sortKey`. Front objects/tiles are drawn last → they **occlude** what's behind.
Tall sprites hide the tiles and objects behind them for free, because those were drawn earlier.

- **Ground** can be drawn as a separate back layer in pure grid order (it never occludes objects),
  then objects/units sorted by the key above — a common optimization. Either way the rule holds.
- **Moving units** re-sort by their current tile each frame; a unit on a front tile draws over a
  building behind it, and vice-versa.
- **ONE sorted container per scene (2026-07-03).** Pixi's zIndex only sorts **siblings** — a nested
  sub-container is one opaque unit to its parent and can never interleave. Both stages therefore put
  **everything that occupies ground — props, rubble field, skyline, buildings, fighters, corpses —
  into a single `objectLayer`** with `zIndex = depthKey(front cell)` (units: `fx + fy`, live each
  frame via `Unit.sync`; corpses nudged −0.3 so the living walk over them). This is what "render the
  colonists in the same layer as the buildings" means. `buildObjectLayer(…, into)` appends into the
  shared container; the town's rebuild sweeps only `OBJ_LABEL`-tagged children so unit sprites
  survive. Flat ground overlays (roads, decals, spoils) stay in their own layers **below**; FX,
  bars, and floaters stay **above**. The pre-fix symptom: separate rubble/unit layers drew camp
  buildings over foreground skyline towers, and colonists walked over roofs.
- ✅ **STRIP DEPTH for battle buildings (2026-07-04).** One depth key per N×N building swallowed
  fighters hugging its side walls (owner: attackers "went under the texture of the raider HQ" —
  a fighter west of a 4×4 is in FRONT of that wall but sorted behind the whole sprite's
  south-corner key). BattleStage now slices each standing building into **tile-wide screen
  columns** (`HALF_W` strips of the texture), each with `zIndex = the column's front footprint
  edge`: `d0 + 2(n−1) − min(n−1, |columns off centre|)`. A fighter only sorts against the strip
  sharing its screen column — geometrically correct occlusion on every side. Rubble (flat) drops
  back to a single sprite at the south-corner key.
- ✅ **STRIP DEPTH promoted to the TOWN (2026-07-06).** `ObjectLayer.addStrips` now slices every
  multi-cell **building** into the same tile-wide columns with per-column depth, so colonists
  genuinely **walk behind** buildings (weave column-by-column) instead of snapping fully in front or
  behind. This **replaced** the old `resolveUnitDepth` waist-bump (a whole-building lift that can't
  weave). Scoped to `isBuildingType` sprites — rubble/skyline/decor stay single-sprite (or fog-strips
  at a uniform key when straddling the gradient), keeping the sprite count near baseline. Scaffolds
  strip too, so job crews weave behind the rails. Verified: a unit at mid-depth has some building
  strips drawn over it and some behind it.
- ✅ **VIEWPORT CULLING (2026-07-06).** `CullerPlugin` is registered once (in `ObjectLayer`, imported
  by both stages, so it's in place before any `app.init`), and every ground object (`add()` sets
  `cullable`) plus every unit is flagged cullable. Before each `app.render()` the Culler skips objects
  whose GLOBAL bounds (camera transform included) fall off-screen — so **draw cost scales with what's
  on screen, not the whole field** (which grows to a ~64-cell radius). Verified: framed on the well,
  ~1360/1754 objects cull; on-screen strips all render, off-screen all cull (no wrongful culling).
  Cost is a cheap per-object bounds check — a clear win as the map grows, ~neutral on the starter
  camp. ✅ **Extended to ground tiles + FX (2026-07-07):** `GroundLayer` flags every tile `cullable`
  and the pooled FX quads (`fx/Particles.ts`) too, so culling now covers the WHOLE scene, not just
  objects/units. Verified on the starter camp: 2304 ground tiles, 1787 culled off-screen, 517 drawn
  (~78% skipped) with no visible gaps.
- ⏳ **PARKED (very low priority — owner, 2026-07-03): projectiles + particle FX into the sorted
  container too.** They still draw above everything, so a stone arcing behind a tall skyline tower
  won't duck behind it. Fix = same treatment: move `projectileLayer` children and FX particles into
  `objectLayer` with a live `zIndex` from their world position (projectiles: derive gx+gy back from
  the arc's ground line; particles would need a per-particle depth on spawn). Airborne things
  reading "above" is mostly fine, which is why this is parked.

## Stitching / multi-part sprites — when (not) to

**Default: ONE sprite per object** (footprint + full height). Correct and simplest for our scale.

Only split when:
- a single sprite would exceed sane texture size (very large structures), **or**
- you need a unit to pass through the **volume** of a structure with per-row occlusion (rare in
  base-builders; design around it). 

Not needed for the vertical slice.

## Known caveat — the tall-sprite overlap

Footprint-based sorting can mis-order when a **very tall** sprite overlaps a drawable that is in
front of its *base* but behind its *top*. At our heights (modest buildings; units rarely tuck
behind towers) back-to-front by footprint is sufficient. If it ever shows, the fix is to **slice
the offending tall object into row-strips** (each strip sorts independently) or a topological
sort — deferred until actually observed, not pre-optimized.

## Terrain: corner (Wang) tiles

Ground is **not** a random pick of variants (that shows seams). It uses **2-colour corner
(Wang) tiles** — terrain identity lives at lattice **corners** (each corner = texture A or B),
and a cell's tile is chosen by its 4 corners. Adjacent cells share corners, so edges agree by
construction → seamless field, organic A/B patches, **no runtime blending**.

- 2 colours × 4 corners → **16 tiles**, baked offline by [`tools/tilebaker`](../../tools/tilebaker).
- Runtime cost = a hash + an index: [`cornerTileIndex(gx,gy)`](../../shared/src/corners.ts)
  (bit order Top,Right,Bottom,Left). The corner grid is hash-noise now; real terrain data later.
- Reference: cr31 / boristhebrave Wang-tile articles.

## Roads — directional autotiles

Roads are a flat **overlay** on the dirt (above ground/decals, below objects/units). A road is just a
**cell** (no stored orientation); the tile is chosen from which of its 4 grid neighbours are also
roads, encoded as a 4-bit mask **NE=1, SE=2, SW=4, NW=8** (see `RoadLayer.ts`).

Two coexisting sets:

- **Classic** (`tile-road-*`, 128×64): **6 base tiles + mirror flips** — only mirror flips are
  lossless on the 2:1 diamond, and they cover all 16 states from straight/corner/cornerN/tee/cross.
  Compact, but flipping **mirrors textured detail** (stones, curb shading) which can read wrong.
- **Cobble** (`road-iso/m{mask}.png`, default): **all 11 connected pieces explicit, no flips** — 2
  straights, 4 corners, 4 tees, 1 cross, each **rotated** (never mirrored), so photographic cobble
  never looks reversed. Each tile is **keyed by the directions it connects**, so the renderer is a
  direct `set[neighbourMask]` lookup (`buildRoadLayerMasked`). End-caps (1/2/4/8) and isolated (0)
  fall back to a straight stub.

The cobble set is **baked offline** from 4 authored **top-down** pieces (straight, tee, cross,
corner) by [`tools/tilebaker/road-iso-bake.mjs`](../../tools/tilebaker/road-iso-bake.mjs): rotate
each 0/90/180/270 in top-down space for every orientation, then one affine maps the square cell → a
2:1 iso diamond (**rotate 45° + squash Y to half**). Because all pieces come from one square grid at
one road width, they tile seamlessly. Tiles are ~485×184; the engine scales them to the 128-px cell
(`roadTune.scale ≈ 0.264`, centred). Swapping sets is one flag (`setRoadAlt`); both render through the
same neighbour-mask logic.

## Future terrain options (not used yet)

Current ground is a single flat self-seamless dirt + procedural per-cell debris (pragmatic, good
enough). If ground quality ever needs to go further, two established techniques (from Dong, Zhou &
Paul, *Tile-Based Interactive Texture Design*, Edutainment 2008) are the right tools:

- **ω-tiles** (Wei 2004; Ng 2005; Dong 2008) — a small tile set that tiles the plane
  **non-periodically** without the corner-mismatch problem. The principled fix for the faint
  single-tile repeat we still have — preferred over hand-rolled corner/edge combos if we revisit a
  tiled base.
- **Poisson (gradient-domain) composition** — blends an inserted element/object into a tile with
  **no seam** (matches gradients, not just alpha-feather). Better than alpha-blending for baking
  debris, and the basis for compositing objects onto the ground.
- Their **multi-source object composition** (GrabCut rough mask → optimized boundary → Poisson) is
  directly relevant to the **object layer** if we ever composite sprites into the scene.

These are heavier (GA patch-selection, graph-cut, Poisson solver) — a texture-design tool, not
needed for shipping ground. Recorded so the options aren't lost.

## Fog border + camera clamp (✨ OURS — slice)

The play area is an **isometric diamond** but the screen is a **rectangle**, so the four screen
corners fall outside the diamond. Showing the page background there reads as an ugly blank zone.
Fix (mirrors the reference fogged surround):

- **Fogged margin.** `buildGroundLayer` renders `FOG_MARGIN` (=20) extra cells of the same dirt in
  every direction beyond the play grid, so the rectangle is always full of terrain. Tiles are
  **tinted progressively darker** as a **2:1 elliptical lens**: full bright (`brightness = 1`) inside
  the lens radius measured in **grid space** (cells) from the lens centre — so the lit region is a
  **2:1 ellipse** on the iso plane (round, but in the grid's own proportion, matching the isometric
  diamond; not a screen-true circle and not a hard Chebyshev diamond) — then fading to `FOG_DARK (0.1)`
  over `FOG_BAND` (=3) cells past the rim. `FOG_INSET` (=1) pulls the rim in by a cell. The fog is
  cosmetic (a sprite tint only); placement/occupancy/walkability/scavenge all run off the grid
  `[0,GRID)`. The Pixi background is dark (`#14130f`) so any sliver past the field reads as fog, not brown.
- **FOG = WATER — light follows water.** ✨ OURS (owner, 2026-07-03; supersedes the short-lived
  Town-Hall-tier rule). `fogTint` takes a list of **lenses** (`FogLens {cx, cy, r}`) and lights their
  **UNION** (overlapping wells merge into one glow; brightness at a cell = its brightest lens).
  - **Home town:** one lens per **working water source** (built, tier ≥ 1), radius = **its water
    range + `FOG_WATER_BONUS` (2)**. With no water at all, the camp huddles in a default
    `FOG_T0_REVEAL` (7) "campfire" lens on the ruined oasis. The table today:

    | source | water radius | fog lens |
    |---|---|---|
    | OASIS well, tier 0 (ruin) | — | 7 (default) |
    | OASIS well, tier 1+ | 7 | 9 |
    | aux well (Auxiliary Well) | 6 | 8 |

    Progression: **pushing aux wells outward spreads the light with the water network** — that (not
    the Town Hall) is the road to the tier-8 field. When `WATER_RANGE` later gains per-tier values,
    the fog follows automatically. `IsoStage.syncFog()` re-bakes the ground + decal tints whenever
    the lens set changes (well repaired, aux well raised/recycled); units and objects re-tint through
    the live `fog` closure on their own rebuilds.
  - **Battle maps (raid + defend):** a **fixed tight lens** `RAID_REVEAL (12)` on the map centre —
    an enemy camp, or your town under attack, always feels closed-in.
- **Objects & units share the fog.** `buildObjectLayer` tints each sprite by the **darkest cell of its
  footprint** (`fogTint`, the same function the ground uses), and `Survivors` re-tints each unit by its
  current cell every frame — so a building, rubble pile, or colonist standing in the fogged row darkens
  to match the tile under it instead of popping. (`fogTint` is exported from `GroundLayer`.)
- **Big sprites straddling the rim get STRIP tints.** One flat darkest-cell tint turns a 4×4 wreck
  half-in/half-out of the fog into a black cutout against still-lit ground. When a footprint's fog
  spread exceeds a threshold, `buildObjectLayer` slices the canvas into `HALF_W`-wide vertical strips
  (runtime `Texture` sub-frames — no asset change) and tints each by the mean fog of the footprint
  **diagonal** it stands over (screen-x ↔ `gx − gy` in iso projection) — the sprite shades across
  itself in the same steps as the tiles beneath it (`addFogStrips` in `ObjectLayer.ts`).
- **Ground detail = micro prop decals.** Transparent props cut from the decal strips
  (`assets/decals1.png` / `decals2.png` → `rock1, rocks1, cracks1, rockgrass1, grass1, shrub1,
  planks1`; `debris1` cut but unused — too noisy). Each is fitted **small** (~half tile width) into a
  128×96 canvas (bottom-aligned, baked soft shadow; `DecalLayer` anchors at (0.5, 0.9) so the base
  sits on the tile) — they're micro detail, not tiles. A deterministic ~8% of cells get one, kept
  inside the lit area so none sit on a fog tile.
- **Camera:** see **§THE CAMERA RULESET** below — ONE rule for every isometric screen.

The fog constants live at the top of `IsoStage.ts` (town: `FOG_WATER_BONUS`/`FOG_T0_REVEAL`, plus
`WATER_RANGE` which the lenses derive from) and `BattleStage.ts` (`RAID_REVEAL`); tune the fog
depth/darkness there. Past the light's rim, THE SKYLINE's ruined high-rise shells crowd the horizon
(rubble.md §Skyline).

## THE CAMERA RULESET (✨ OURS — one rule, every isometric screen)

Owner ruling (2026-07-03): camera behaviour is specified ONCE and applies to **all isometric
displays** — town, raid, defend, and any future stage. Implementation: `client/src/engine/IsoCamera.ts`
(`clampCam` + `wheelZoom` + the shared constants); a new screen imports it and gets the standard feel.

- **Pan is WALLED**: the viewport stays inside the play diamond's bounding box expanded by
  `PAN_HEADROOM` (3.5) cells of fog — you can peek a little into the dead city but never wander off
  the field. If the walled box is narrower than the viewport on an axis (zoomed far out), the camera
  centres on that axis. The clamp runs after **every** camera write — drag, wheel, centring, and each
  cinematic-glide step.
- **Zoom**: cursor-anchored wheel (the world point under the mouse stays fixed), ×1.1 per notch,
  bounded to `[MIN_ZOOM 0.5, MAX_ZOOM 1]`. The max is **native 1:1 pixels** — past it sprites
  upscale and blur, so raising it is a deliberate decision, not a per-screen tweak. Cinematic writes
  (e.g. the raid intro's 2.1× establishing shot) may exceed the player bound; player input is what's
  governed.

## Checklist for the client implementation

- [ ] `gridToScreen(gx,gy)` and `screenToGrid(sx,sy)` using the constants above.
- [ ] Sprite anchor set from `(canvasW/2, canvasH − N*32)` per asset's footprint N.
- [ ] Single sorted draw list with the `sortKey`; ground may be a fast separate back layer.
- [ ] Footprint occupancy map for placement/pathing/selection (N×N cells).
- [ ] Hit-testing accounts for tall sprites overhanging rear tiles (test front-to-back).

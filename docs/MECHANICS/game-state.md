# Game state — settlement model & server authority

Status: ✨ OURS. The authoritative model for a player's base. Lives in **`@wn/shared`** (imported by
both client and server) so the rules are defined exactly once; the **server owns the truth**
(ADR-0001).

## Model (`shared/src/game/`)

```
Settlement { cols, rows, buildings: PlacedBuilding[], roads: Road[] }
PlacedBuilding { id, type, gx, gy, tier, health }   // gx,gy = NW footprint cell; tier 1..N
Road { gx, gy }                                      // auto-tiled from neighbours (no stored axis)
```

**Building catalog** (`catalog.ts`) is the single source for each type's gameplay data: its **N×N
footprint** and a **per-tier** list of `{ name, maxHealth, housing, storage }`. A building's `tier`
selects the tier data (some buildings upgrade — e.g. well T1 *Well of Hope* → T2 *Spring of Life*). The client maps
catalog type+tier → its sprite registry (canvas + pivot for rendering); the server uses footprint +
`buildingMaxHealth(type,tier)` to stamp a new building's starting health. (Costs/production later.)

| type | footprint | tiers |
|------|-----------|-------|
| townhall | 4×4 | 2 (Town Hall / Town Center) |
| well | 4×4 | 2 (Well of Hope / Spring of Life) |
| auxwell | 2×2 | 1 (Auxiliary Well; +100 storage) |
| dwelling / farm / storehouse / mill | 2×2 | 1 |
| tower | 2×2 | 1 |

### Build costs (deducted on placement)
Each building's `cost` (in `catalog.ts`) is spent up front when placed; you can't build if you can't
afford it (the placement footprint turns red). Known so far (from the canonical design): **Simple Dwelling = 20 Mineral + 10 Mechanical**, **Stone Tower =
50 Mechanical**, **Town Hall = 70 Biological + 70 Mineral + 70 Mechanical**. Other costs **pending**. (Gold/parts costs later.)

### Build caps — how many of each you may have (confirmed for Tier-1 Town Hall)
**Caps are driven by your Town Hall's tier.** With **no Town Hall, every cap is 1** — which (with
the Town-Hall-gate below) means the only things you can raise pre-Town-Hall are the **Town Hall**
itself and the **Stone Tower**. A higher-tier Town Hall raises the caps further (tier-2+ values
**pending**). The central **OASIS well is unique at every tier — you can never have two.**

| Building | No TH | **Town Hall T1** | Notes |
|---|:--:|:--:|---|
| **OASIS well** (Well of Hope → Spring of Life) | 1 | **1 (unique)** | the camp's water source; **pre-placed** (repaired from the Tier-0 ruin), upgrades T1→T2 — not re-buildable. Distinct from the Auxiliary Well below. |
| Simple Dwelling (houses) | 1 | **3** | |
| Small Farm | 1 | **5** | +4 food at T1, **+7 at T2** (owner, 2026-07-04); T2 gate/cost provisional |
| Auxiliary Well (*Water Reserves*) | 1 | **2** | a **separate, smaller** secondary well (type `auxwell`, 2×2, +100 storage each). The 2×2 well's name **is** "Auxiliary Well". |
| Town Hall · Martial Hall (barracks) · Radio Transmitter · Simple Storehouse · Scrapyard · Supply Depot · Strategic Command | 1 | **1 each** | |
| Road | 1 | **100** | Town-Hall-tier capped like every building — see the road note below |
| Stone Tower | 1 | _provisional 6_ | not in the confirmed Tier-1 list; cap is a placeholder |

> ✅ **Enforced** (client + shared `canPlaceBuilding`, keyed off `townhallTier`): you can't place
> past a building's cap — the placement highlight turns red and the click is rejected. Caps live in
> the catalog as `caps: number[]` indexed by Town Hall tier (index 0 = no Town Hall). The OASIS well
> is unique → 1 at every tier.

#### Town Hall tiers — T2 "Town Center" (✨ OURS, provisional)

The Town Hall upgrades **T1 *Town Hall* → T2 *Town Center*** via the standard upgrade **job**
(target tier's colonist crew + scaffold + timer; the tier lands on the blue ✓). The T2 numbers are
**✨ OURS provisional** — nothing tier-2 was captured in a reference except that the Spring of Life
**requires a Tier-2 Town Hall**, which this tier satisfies:

| | T1 Town Hall | **T2 Town Center** |
|---|:--:|:--:|
| Upgrade cost | — | 200 Bio · 200 Min · 200 Mech |
| Upgrade parts | — | 10 Sheet Metal · 10 Rope · 5 Wood Plank (✨ owner, 2026-07-07) |
| Crew | 5 colonists | 5 colonists |
| Max health | 1000 | 2000 |
| Housing | 5 | 10 |
| Storage | 100 | 200 |

The **upgrade parts** are named salvage items, on top of the bulk resources — spent up front when the
upgrade is ordered (short on either → a warning, same as an unaffordable build), and shown as icons in
the building's upgrade panel. Recycling a Town Center refunds them (parts are components you unbolt).
Catalog: per-tier `completionParts` (`TierDef`), distinct from the build-time `completionParts` an
Auxiliary Well uses.

**Crews (owner, 2026-07-04): Town Hall and Stone Tower need a 5-colonist crew for BUILD,
UPGRADE and RECYCLE** (catalog `colonistsRequired`; every other building defaults to 1).

**TH-2 build caps are still pending** — until they're specced, `buildingCap` clamps to the
last known entry, so a T2 Town Hall keeps the T1 caps table above. Art:
`sprites/buildings/townhall-t2.png` (512×512, same 4×4 frame/pivot as T1; owner-fitted).

#### Roads — Town-Hall-tier capped

Roads are a **painted tile**, not a placed sprite, but they're a **row in the same catalog caps
table** as every building (`BUILDINGS.road.caps`, read via `buildingCap('road', townhallTier)`):

- **Cap:** **1 without a Town Hall, 100 at Town Hall tier 1** — matching the canonical *Quantity
  Allowed 100* once founded. So before the Town Hall the player can't extend the road network beyond
  the starter ring (which already exceeds the cap of 1); the Store card is greyed with *"Requires a
  Town Hall first"* and shows the eventual `current / 100`.
- **Where:** Road lives in the **Store** (Housing tab), not the toolbar — like every other buildable.

## Fresh-account initial state (✨ OURS)

The exact seed a brand-new account starts with — the canonical "game state array." This table is the
**single source of truth**; once the set is complete it becomes a `FRESH_ACCOUNT` constant in
`@wn/shared` that the server uses to create a new player. Listed values are final; the rest are
**pending** (to be defined).

### Currencies & resources
The raw account seed is **40 gold and 0 of each resource**, plus a pre-placed **Tier-0 well** (a
ruin) at the map centre. The opening quest (advisor **Ashlen Rose**) is **"Repair the Well"**;
completing it grants the **+55 of each** below and raises the well to **T1 *Well of Hope*** (+200
storage each). So a player effectively begins real play holding **55 / 55 / 55** under a 200 cap.

| Resource | Account seed | After first repair |
|---|---|---|
| **Gold** (premium currency) | **40** | 40 |
| **Biological** | 0 | **55** |
| **Mineral** | 0 | **55** |
| **Mechanical** | 0 | **55** |
| _(food / water / other?)_ | _pending_ | _pending_ |

> **Tier 0** = a building pre-placed in a ruined/un-repaired state; repairing it promotes it to
> tier 1 (distinct from normal construction). Used for the tutorial well; the model + UI for it are
> a future task.

### Storage (dynamic cap)
Resource caps are **not fixed** — they are the **sum of `storage` provided by the player's
buildings**. Not every building provides storage; a building's `storage` value raises the cap of
**each** resource type (Biological / Mineral / Mechanical) by that amount. (Gold is uncapped.)

> `cap(resource) = Σ buildingStorage(b)` over all built buildings.

| Building | Storage (per resource type) |
|---|---|
| **Well** (*Well of Hope*, T1) | **200** |
| Well (*Spring of Life*, T2) | _pending_ |
| Storehouse / Town Hall / others | _pending_ |

✅ Paradox resolved: the pre-placed well becomes T1 on the first repair, supplying **200** storage —
comfortably above the **55** the repair grants. (Before the repair the player holds 0, so no cap is
needed.)

### Settlement, population & progression
- **Map:** _pending_ (engine currently uses a 24×24 grid).
- **Starting buildings / roads:** ✅ **implemented** — **only** a **Tier-0 (ruined) OASIS well** at
  the map centre. No roads, no Town Hall, nothing else. The well renders the `well-t0` ruin art;
  repairing/upgrading it → T1 *Well of Hope*.
- **Opening quest:** Ashlen Rose → **Repair the Well** (grants the +55 of each above). *(The repair
  reward/quest flow is not wired yet; today the well is upgraded via the info-panel Upgrade button.)*
- **Population / colonists:** derived from housing (built buildings only — the **Town Hall provides
  no housing** (✨ owner, 2026-07-04); housing comes from the OASIS well and each **Dwelling +8**).
  A dedicated starting-colonist count floors population at the 5 founders.
- **Progression:** chapters + quests ✅ wired ([quests.md](quests.md)); level/XP ✅ wired to the
  canonical curve ([progression.md](progression.md)) incl. the LEVEL UP screen; reputation model
  _pending_.

### Top HUD (✨ OURS, art-framed)
Two steel plates (`/ui/hud-left.png`, `/ui/hud-right.png`; rendered by `TopHud.tsx`), laid out per the
reference HUD layout:
- **Player panel (top-left):** portrait disc · player **name** · **XP bar** · **player level** · **Gold**
  (premium) · **reputation level** + **total reputation points**. Player level runs the **canonical
  curve** (`levelProgress` from `@wn/shared` — [progression.md](progression.md)): the badge is the raw
  `levelForXp` and the bar reads `into / span XP` within the level; crossing a level raises the
  **LEVEL UP screen**. The rep level/points readouts run the **leaderboard-fitted
  curve** — rep level `L` from `52·L²` points ([progression.md](progression.md) §Reputation level).
  Each text is pixel-aligned to art-supplied centre marks (`top-left-red-centers.png`).
- **Resource bar (top-right):** the four meters — **Colonists (free/total) · Biological · Mineral ·
  Mechanical** — in the four slots. The plate's right disc (the canonical unresolved "droplet" stat) and
  the small button row are decorative for now. Per-meter **+** (buy-with-Gold) is _pending_.

### Build flow — scaffold → collect (matches the canonical design)
Build / repair / scavenge are **two-phase**, like the canonical design: the action raises a **scaffold** and
workers walk over and run the timer — but the timer elapsing does **not** finish it. A **blue COLLECT
tag** then hovers over the scaffold; only when the player **clicks it** is the job finalized (building
raised / well upgraded / rubble cleared), **salvage awarded**, and the **workers sent home**. Until
collected the workers stand reserved (so the loop is an active "tend your base," not fire-and-forget).
- Engine: a job is *ready* when `obj.work && now ≥ work.end`; `updateJobs` no longer auto-finishes,
  `collectJob(gx,gy)` finalizes. The ready set is pushed to the UI via `onReadyJobs` (the `CollectButtons`
  overlay, re-anchored on camera move). Ready jobs **persist across reload** — you still must collect them.
- **Scaffold art** is in: `scaffold-1x1/2x2/4x4.png` (transparent cages, keyed by footprint via
  `scaffoldKey`). A building being *raised* shows **only** its scaffold (the structure appears on
  collect); repair/scavenge overlay the scaffold on the existing structure/rubble. Raised in `startJob`,
  cleared in `collectJob` (both rebuild the object layer). 3×3 falls back to the 4×4 cage.
- _Pending:_ **item-supply gate** — some buildings need supplied parts (e.g. 1 battery) before COLLECT
  works. Stubbed in `collectJob`; needs a parts inventory first. The collect cue is still the placeholder
  blue ✓ tag (the "scaffold-as-indicator / glow" polish is an open design choice).

### Build menu + info panel (✨ OURS)
All windows share one 9-slice frame — the **slim** `.wn-window` (`/ui/window-frame-slim.png`, 10px
border); the old chunky 46px frame is retired.
- **Store / build menu** (`Store.tsx`, opened by the toolbar **🔨 Build**): tabbed —
  **Housing · Production · Defense · Walls**, each tab labelled with an icon (housing / mechanical /
  combat-shield-swords / idle-workers·placeholder), with **CANCEL** top-right. Cards show thumbnail,
  `built/cap`, cost, and a **BUILD** button (blue when buildable; grey + gated when no Town Hall / at
  cap / unaffordable). The player's resources sit in a **footer** at the bottom.
- **Building info panel** (`InfoPanel.tsx`, anchored over the selected building): name · tier · the
  **caps it provides** (+housing/+food/+water) · health bar · **Upgrade** (or **Repair** at tier 0) ·
  and a bottom row of **RECYCLE** + **REPAIR**. RECYCLE is **disabled for the unique OASIS well**;
  REPAIR is **disabled unless the building is damaged**. (Footprint is not shown — read the building.)
- **Admin menu** (toolbar, toggled by the HUD screw): **Damage** (hurt the selected building) · Reset ·
  Clear · Reset All — test hooks, hidden in normal play.

## Rules (pure functions, `settlement.ts`)

Deterministic and **immutable** — every mutation returns a new `Settlement`, so the same inputs
always yield the same result (server authority + future replay/lazy-time rely on this).

- `occupiedCells(s)` — every cell taken by a building footprint or a road.
- `inBounds`, `canPlaceBuilding(s,type,gx,gy)`, `canPlaceRoad(s,gx,gy)` — bounds + no overlap.
- `buildingAt(s,gx,gy)` — the building covering a cell.
- `placeBuilding`, `placeRoad`, `removeAt` — return the next state.
- `canUpgrade`, `upgradeBuilding` (next tier + full health), `damageBuilding` (destroyed at ≤0),
  `repairBuilding` (full health for current tier).

The client uses these for optimistic placement/validation; the server uses the **same** functions to
validate and apply authoritatively, so client and server can never disagree on the rules.

## Production — Small Mill, Small Mine & Forge (derived 2026-07-04)

Dedicated producers per resource ("Mill = biological, Mine = mineral, Mechanics workshop =
mechanical"; ✨ ours calls the mechanical producer the **Forge** — owner art, 2026-07-04). All
produce by **continuous accrual into a buffer** — not a fixed collect cycle. Mine and Forge mirror
the Mill's measured numbers below (no Mine/workshop panel captured yet — retune from a reference):

- **+1 Biological every 18 s**, banked into a **50-unit buffer** → **exactly 15:00 from empty to
  FULL** (derived from the frame: 7/50 at 00:12:45 — every number lands on 18 s flat).
- **HARVEST** (info-panel primary) banks whatever's accrued, whenever pressed (storage-clamped like
  every gain). Fractional-unit progress carries across a harvest.
- **At FULL, production stalls** — anything past the buffer is lost, so checking in pays. A FULL
  mill raises the **blue ✓** over itself (the same collect overlay as jobs); clicking it harvests
  without opening the panel (owner, 2026-07-04).
- Panel readout (canonical layout): `Tier N · Time: HH:MM:SS` (to full; `FULL` when stalled) on
  one row, HARVEST, then the live `n / 50` buffer row.
- Engine: `prodAt` epoch on the building (lazy-time — no tick; the buffer is derived on read), so
  offline accrual just works. Constants `MILL_RATE_MS` / `MILL_BUFFER` in `IsoStage.ts`.

## Recycle ✨ (owner, 2026-07-03)

Tearing a building down is a **job like any other** — no instant vanish:

- RECYCLE (info panel button or the delete tool) sends **1 colonist** over; the **scaffold** goes
  up over the structure; the timer runs **half the build time**; then the **blue ✓** waits.
- The info-panel button asks **"Are you sure?"** first (owner, 2026-07-03) — a `ConfirmDialog`
  (RECYCLE / CANCEL) that also dismisses itself if the selection changes, so a stale confirmation
  can never fire against a different building.
- Collecting the ✓ **refunds 50 % of the base build cost** (floored, clamped by storage caps —
  same banking rule as salvage) **plus 100 % of the building's `completionParts`** (owner,
  2026-07-03: recycling the Auxiliary Well recovers its **Car Battery** — named parts are
  components you unbolt, not materials that burn). Both are presented with the shared spoils
  scatter + "+N" floater, and the site is cleared.
- An **un-built construction site** cancels instantly with a **full refund** (nothing stood yet).
- The **OASIS well is never recyclable** (the colony IS the well); **roads lift instantly**.
- open: refund upgrade-tier costs once tier costs land; server-side this becomes a `recycle`
  action validated by the same shared rules.

## Player saves — server-durable (✨ 2026-07-04)

**localStorage is only a cache.** (It evaporated with a browser-profile reset on 2026-07-04 and
took the owner's town with it.) The durable copy is the server's SQLite `player_saves` table:

- Every client `save()` stamps `savedAt` (epoch ms) into the payload, writes the cache, and
  **debounce-pushes** (2.5 s) `PUT /api/save/:id` — fire-and-forget.
- Boot pulls `GET /api/save/:id` and the **newer of (server, cache) wins** before `load()` runs.
  A factory reset wins naturally (its fresh save carries a newer stamp).
- The server upsert is also newer-wins (`WHERE excluded.saved_at >= player_saves.saved_at`), so a
  stale tab can't clobber fresher progress. Player id is fixed `commander` until accounts exist.
- **Static hosting degrades cleanly:** no `/api` → both calls fail silently → cache-only (the old
  behaviour). Dev runs the server via the `server` launch config (port 3000, Vite proxies `/api`).

## Server (`@wn/server`, Fastify)

Holds the authoritative `Settlement` and exposes:

| method + path | purpose |
|---|---|
| `GET /api/health` | liveness |
| `GET /api/settlement` | current authoritative state |
| `POST /api/settlement/actions` | apply one action (`placeBuilding` / `placeRoad` / `remove` / `upgrade` / `damage` / `repair`); validated via shared rules, returns new state or `400` |
| `POST /api/settlement/reset` | clear to an empty grid |

**Persistence:** in-memory for the vertical slice; **relational (Postgres) per ADR-0001** comes
later, behind the same model. Lazy-time resource/production state attaches to this model when the
economy lands.

# Salvage — named parts, drops, and the item economy

> The **salvage pillar**: besides the bulk resources (biological/mineral/mechanical/gold), the
> wasteland yields **named parts** — rope, sheet metal, a car battery — that gate builds and unit
> training. Items are the tactile "I found a thing" layer over the resource economy.
>
> Canonical item list: [`shared/src/game/items.ts`](../../shared/src/game/items.ts). Combat's loot
> flow: [combat.md §9](combat.md).

---

## 1. What an item is

- A **named part** with an id, display name, and 64×64 icon (`client/public/sprites/icons/
  icon-part-<id>.png`). Items stack by count in the **parts inventory** (UI TBD).
- Items are **not** resources: they don't flow through storage caps or production rates; they are
  found, dropped, spent.

## 2. Sources (where items come from)

| Source | Items | Confidence |
|---|---|---|
| **Scavenging rubble** in the town map | **rope**, **sheet-metal** | owner (2026-07-02) |
| **Raid loot** — destroying the **raider well** | **mug**, **earthen-pottery** (initially logged as "ceramic vase"; named Earthen Pottery) | owner (2026-07-02) |
| Raid loot — other buildings' "Dropped Parts" (Axle T5; Ramshackle Tower) | per-building tables | TBD |

**Rubble providers are per IDENTITY** ✨ (owner direction, 2026-07-02): each rubble kind has its
**own list of possible provider sets**, and a scavenged pile yields exactly **one** — picked
deterministically from its cell (same `rollDropSet` model as raid buildings; a map replays
identically). **The scavenge popup SHOWS the pile's find** ✨ (owner, 2026-07-02: "I'm clicking
on all rubble and no infobox shows sheets or ropes"): part icons under the resource row — the
town half of drop scouting, mirroring the raid hover infobox. One roll serves both the popup and
the payout (`IsoStage.rubbleParts`), so the promise can't drift from the grant. The rope/sheet-metal pair anchors generic debris; the identity assignments are
✨ OURS (diegetic, tunable — the table is `RUBBLE_DROP_SETS` in `items.ts`):

| Rubble identity | Possible sets |
|---|---|
| generic debris (01/02/03/07/08 + default) | { rope } · { sheet-metal } |
| ruined hut (04) | { wood-plank } · { rope } |
| overgrown mound (05) | { rope } |
| cistern/tank (06) | { water-filter } · { sheet-metal } |
| wrecked car | { car-battery ×2 } — fixed ✨: the map's ONE car covers BOTH Auxiliary Wells the cap allows (1-battery bill each since 2026-07-04, §3); a variable set could soft-lock the build |
| ruined church | { earthen-pottery } · { wood-plank } |
| crashed airliner | { energy-cell + sheet-metal } · { sheet-metal ×2 + rope } |
| machinery wrecks (01–04) | { fishing-wire } · { sheet-metal } |

- **Raid drops ride home with the survivors — ONE part each, PLAYER-PICKED** ✨ (owner, 2026-07-02):
  each surviving attacker carries exactly one named part home (haul ≤ survivors). The **victory
  screen** (the canonical "Parts Discovered" strip with count badges + "You have more parts /
  MORE…") is the pick: every part found is listed with **▲▼ steppers**, pre-filled **needed-first**
  (items the player marked *needed* in the inventory), then **destruction order** ("first razed,
  first looted"), until the survivor slots fill (`taking x/N`). If the player doesn't adjust (or
  there aren't enough survivors for everything), the engine default = that same pre-fill. Dead
  attackers carry nothing. Bulk salvage uses the `CARRY_CAP` rule (combat.md §9).
- **"Needed" mark** ✨ (owner, 2026-07-02; naming provisional): an inventory-card toggle flagging an
  item type as wanted — raiders grab those first on the victory pre-fill. Persisted with the save.
  (Marking a part you own none of needs the wish-list pass — later. Likely merges with the WISH
  LIST concept, §2b.)
- **Defence collects everything automatically** ✨ (owner, 2026-07-02): when your base is attacked,
  all parts and resources the defence yielded are credited **automatically on resolution** — the
  replay is **view-only** ("how did my base do"), never a claim flow. Closing the replay early
  fast-forwards the deterministic sim, so the true outcome is banked either way.
- **Drops come in SETS, per building instance** (two Raider Wells,
  Tier 1, showing *different* "Dropped Parts" — one a 2-item set, the other a 3-item set). A building
  type does **not** roll items independently — it has a **few fixed drop sets**, and each instance
  carries exactly **one** of them. **Our version keeps the variety but bans casino randomness** ✨:
  the set is picked **deterministically at base-GENERATION time from the base's seed** (`rollDropSet`
  over the type's `RAID_DROP_SETS`), then **frozen into the `defenderSnapshot`** like the layout.
  The battle sim never rolls anything → replay parity holds; same base always shows/drops the same
  set; different bases differ → scouting has value. (The raider well's known set is { mug,
  earthen-pottery }; its second observed set — 3 items — is unidentified, add when confirmed.)
- **Hovering a building in attack mode shows its infobox** (the box appears on *everything* hovered, **walls included**: Raider Hut T1, Hothouse,
  Rubble Catapult T3, Cannon Tower T3, Settler House, Large Forge, **Metal Plated Walls T6**):
  building name, `Tier: N`, and **"Dropped Parts:"** with the item icons — so the raider can pick
  the target carrying what they need. This is the in-battle half of scouting (View Colony is the
  pre-battle half, combat.md §5).
- Our demo raider base's central is the **Raider HQ** art; the canonical mug/vase dropper was the
  **raider well**. Until raider-well art exists, the central raider building carries its drop pool.
- **Every raider building type has drop sets** ✨ (owner, 2026-07-02: "you need to drop these new
  items when destroying buildings"). Thematic assignments, one set per instance (position-seeded
  `rollDropSet` at base definition, frozen in the snapshot):

  | Raider building | Possible sets |
  |---|---|
  | raider HQ (central) | { mug · earthen-pottery } · { mug · earthen-pottery · energy-cell } ✨ (stand-in for the observed-but-unidentified 3-item set) |
  | gas station | { old-tire } · { car-battery } · { old-tire + sheet-metal } |
  | defense tower | { worn-car-spring } · { electric-motor } · { sheet-metal ×2 } |

  **The seed** ✨: instance rolls mix the building's position with the save's **`worldSeed`**
  (rolled ONCE when a save is created, persisted, never re-rolled — `IsoStage.worldSeed`). So
  Axle's camp differs from world to world but is **set in stone within one world** — visible on
  hover before the raid, identical on every replay. When the Postgres backend owns world state,
  `makeRaiderBase(worldSeed)` runs server-side at world generation and the seed moves with it.

- **Drops land ON the isometric field** ✨ (owner, 2026-07-02; matches the canonical design — references show
  part crates piling up where buildings fell and "+N" resource floaters pinging live): when a
  building is destroyed, its part icons **toss out of the wreck onto nearby tiles** (with a dust
  puff on landing) and stay there for the rest of the battle; **resources scatter the same way**
  (one leaf/drop/cog icon per resource type in the wreck's yield); a **"+N" per-resource floater**
  rises over the wreck (raid mode — the attacker's live gain readout). Render-only: the sim's
  loot accounting (destruction order, survivor slots) is unchanged; the field art is a mirror.
- **Hover-to-sweep** ✨ (owner, 2026-07-02): brushing the cursor over a landed spoil icon pops it
  (a puff, gone) — a purely cosmetic declutter. Swept or not, **everything is still collected at
  the end of the battle**; the field icons are litter, not pickups.
- **Spoils self-clean after ~5 s** ✨ (owner, 2026-07-02): a landed spoil lies 5 seconds, then
  fades out on its own — sweep it or don't, the screen tidies itself. One shared system
  (`engine/fx/Spoils.ts`) drives **all three scenes**: raid, defend, and the HOME TOWN — clearing
  rubble scatters the pile's parts + resource icons onto the iso plane the same way (replacing the
  old screen-space coin burst), with the same "+N" floater and the same 5-second litter rule.

## 2b. The inventory screen

Pressing the **backpack** (bottom-right HUD) opened the canonical **INVENTORY** window:

- A grid of **part cards**: light card, part **name** as the header, large icon, and an **orange
  count badge** top-right (Car Battery ×2, Rope ×1, Energy Cell ×1, Water Filter
  ×1, Wood Plank ×1, Sheet Metal ×1 — exactly our installed icon set).
- Small per-card **action buttons** along the card bottom — the sets differ by part (some cards show
  a gift/give trio, others a single ✕). Semantics unconfirmed (gift-to-friend / discard?).
- Top-right: a row of **category tab icons** with one active (orange) — category filters.
- Bottom strip: **WISH LIST** — *"Ask your friends for these parts!"* + a **REQUEST PARTS** button
  over a row of empty wish slots (the social request-parts pillar, ADR-0001).
- **The full screen has FIVE tabs** (Tier-8 town): **PARTS / UNITS / RESOURCES /
  BUILDINGS / TRAPS** (badged with counts — traps are an inventory category!). At Tier 8 the
  PARTS pages run ~30 named types with counts **in the thousands** (Stuffed Animal ×4266, Rusted
  Axle ×2099, Earthen Pottery ×1498, Mushroom ×1341… full list in the reference data) — parts
  are a **bulk economy** at scale, not trinkets. Wish-list items carry an **✕** to un-wish (the
  player curates it — our "needed" mark is this list's descendant).

## 3. Consumers (where items go)

| Consumer | Items | Confidence |
|---|---|---|
| **Build completion** — the "needs these parts to finish" ✓-panel | Auxiliary Well: **1× car-battery** (✨ owner 2026-07-04, was 2) | owner |
| **Unit training gates** (blueprint screens) | Knife Fighter: 4× sheet-metal + 1× knife · Longbowman: 1× wood-plank + 1× fishing-wire (the "spool" on the stats screen — named Fishing Wire) · Striker (parked): 4× sheet-metal + 1× bowling-ball | stats screens |
| **rope / mug / earthen-pottery / energy-cell / water-filter consumers** | unknown — which builds/recipes needed them | **open** |

> The canonical balance is lost; we know these items *dropped* but not (yet) everything that
> *consumed* them. Rule: record verified sources now, slot consumers as they're confirmed from
> a reference — or design our own (✨) where the trail is cold. Do NOT invent a consumer silently.

## 4. Item catalog (v1)

| id | name | icon | notes |
|---|---|---|---|
| `rope` | Rope | ✅ installed | drops: rubble scavenge |
| `sheet-metal` | Sheet Metal | ✅ installed | drops: rubble scavenge · consumed: Knife Fighter, Striker |
| `car-battery` | Car Battery | ✅ installed | drops: wrecked car ×2 (fixed, §2) · consumed: Auxiliary Well ×1 (✨ was 2) — the loop's first closed circle |
| `wood-plank` | Wood Plank | ✅ installed | consumed: Longbowman |
| `energy-cell` | Energy Cell | ✅ installed | source/consumer |
| `water-filter` | Water Filter | ✅ installed | source/consumer |
| `knife` | Knife | ❌ needed | consumed: Knife Fighter |
| `fishing-wire` | Fishing Wire | ✅ installed | drops: machinery wrecks · consumed: Longbowman · canonical name (was our provisional "spool") |
| `bowling-ball` | Bowling Ball | ❌ needed | consumed: Striker (parked) |
| `mug` | Mug | ✅ installed | drops: raider well |
| `earthen-pottery` | Earthen Pottery | ✅ installed | drops: raider well · canonical name (was our provisional "ceramic vase") |
| `worn-car-spring` | Worn Car Spring | ✅ installed | canonical part name (inventory) · source/consumer |
| `electric-motor` | Electric Motor | ✅ installed | source/consumer |
| `old-tire` | Old Tire | ✅ installed | source/consumer |

Missing icons are queued in [`requests/TODO.md`](../../requests/TODO.md).

## 5. Build increments

1. **Item catalog + raid drops** (shared): `items.ts`, itemized `lootItems` on `BattleResult`. ← now
2. **Parts inventory** (state + UI): a per-player item store; battle-details shows the named haul;
   scavenging rubble credits rope/sheet-metal.
3. **Spend flows**: wire `completionParts` (the auxwell ✓-panel) ✅ SHIPPED — clicking a gated
   build's ✓ opens the "you need these items to complete your building" panel (live have/need
   counts; FINISH spends the parts; closing keeps the job READY). Unit `requires` training gates
   are still open (need the barracks/training screen first).

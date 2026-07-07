/**
 * Building catalog — the single source for each constructible type's gameplay data (shared by the
 * client renderer and the server rules): footprint + per-tier stats (name, max health). Costs and
 * production land here later.
 */
export type BuildingType = 'townhall' | 'dwelling' | 'farm' | 'well' | 'auxwell' | 'storehouse' | 'mill' | 'mine' | 'forge' | 'tower' | 'radio' | 'road' | 'martial';

/**
 * Store / cap grouping a building belongs to — the labelled category on its store card (Houses,
 * Farms, Water Reserves, Storage, Barracks, Roads, Town Hall). In the canonical design, build caps
 * are tracked per-category; we currently cap per type, so for now this drives Store organisation and
 * keeps our labels matching the source. ('comms' for the Radio is tentative — blank on the freeze.)
 */
export type BuildingCategory =
  | 'town-hall' | 'houses' | 'farms' | 'water-reserves' | 'storage'
  | 'production' | 'defense' | 'barracks' | 'comms' | 'roads';

/** Per-tier data. A building's tier picks one of these (tier 1 = index 0). */
export interface TierDef {
  readonly name: string;
  readonly maxHealth: number;
  /** Colonists (labour) required to build/upgrade to this tier (Details panel "Colonists Required"). */
  readonly colonistsRequired?: number;
  /** Resource cost to reach this tier — used for UPGRADES (tier ≥ 2). The tier-1 build cost is
   *  {@link BuildingDef.cost}. */
  readonly cost?: BuildCost;
  /** Prerequisites to reach this tier (tech + buildings), e.g. Spring of Life needs Excavation + TH-2. */
  readonly requires?: readonly BuildReq[];
  /** Named salvage parts the UPGRADE to this tier consumes, on top of {@link cost} (tier ≥ 2).
   *  Spent up front when the upgrade is ordered, same as the resource cost. Omitted = none. */
  readonly completionParts?: ItemCost;
  /** Population caps this tier contributes. Max colonists = min(Σhousing, Σfood, Σwater). */
  readonly housing?: number;
  readonly food?: number;
  readonly water?: number;
  /** Storage this tier adds to each resource cap (0 if it provides no storage). */
  readonly storage?: number;
}

/** Resource cost to build (omitted fields = 0). Gold is the premium currency. */
export interface BuildCost {
  readonly biological?: number;
  readonly mineral?: number;
  readonly mechanical?: number;
  readonly gold?: number;
}

/** Named salvage parts keyed by item id → quantity (e.g. { 'car-battery': 2 }). Ids are the parts
 *  inventory components (car-battery, rope, energy-cell, water-filter, wood-plank, sheet-metal, …). */
export type ItemCost = Readonly<Record<string, number>>;

/**
 * A prerequisite for a build/upgrade (the Details panel's "Requires:" line). One of:
 *  - a SPECIFIC building (e.g. Tier-2 Town Hall): `{ building, tier }`
 *  - ANY building in a category at a tier (e.g. "a Tier-1 refinery"): `{ category, tier }`
 *  - a researched TECH (e.g. Excavation): `{ tech }`
 * `tier` defaults to 1. Multiple entries are ALL required (AND).
 */
export interface BuildReq {
  readonly building?: BuildingType;
  readonly category?: BuildingCategory;
  readonly tier?: number;
  readonly tech?: string; // research prerequisite (resolved once the research system lands)
}

export interface BuildingDef {
  readonly type: BuildingType;
  /** Store / cap grouping (see {@link BuildingCategory}). */
  readonly category: BuildingCategory;
  /** N×N footprint in grid cells. */
  readonly footprint: number;
  /**
   * How many of this building a player may have, indexed by **Town Hall tier**: caps[thTier].
   * Index 0 = no Town Hall — every cap is 1. Higher Town Hall tiers raise these (tier-2+ values
   * are TBD from a reference; clamp to the last known entry). The OASIS well stays 1 at every tier.
   */
  readonly caps: readonly number[];
  /** Resource cost to place this building (deducted on build). Omitted = free for now. */
  readonly cost?: BuildCost;
  /** Prerequisites that must exist first (ALL required). Omitted = none beyond the Town-Hall gate. */
  readonly requires?: readonly BuildReq[];
  /** Named salvage parts you must supply to FINISH this building — the "you need these items to
   *  complete your building" panel shown when you click the blue ✓ after the build timer.
   *  Two-click flow: place → timer → ✓ → spend these parts → done. Omitted = none. See `salvage.md`. */
  readonly completionParts?: ItemCost;
  /** Tier 1..N (index 0 = tier 1). Most buildings have one tier; some upgrade. */
  readonly tiers: readonly TierDef[];
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  // caps are indexed by Town Hall tier: [no-TH, TH-1, …]. Tier-1 values confirmed from a reference.
  townhall: {
    type: 'townhall', category: 'town-hall', footprint: 4, caps: [1, 1],
    cost: { biological: 70, mineral: 70, mechanical: 70 },
    tiers: [
      // The Town Hall provides NO housing (✨ owner, 2026-07-04 — it's the command building; housing
      // comes from dwellings/wells). 5-colonist crew for build/upgrade/recycle (owner, 2026-07-04).
      { name: 'Town Hall', maxHealth: 1000, colonistsRequired: 5, storage: 100 },
      // Town Center (T2) — ✨ OURS provisional numbers (game-state.md §Town Hall). It's the gate the
      // Spring of Life requires. TH-2 build caps still TBD from a reference → T1 caps carry over (clamp).
      {
        name: 'Town Center', maxHealth: 2000, colonistsRequired: 5, // 5-crew (owner, 2026-07-04; was 20 provisional)
        cost: { biological: 200, mineral: 200, mechanical: 200 },
        completionParts: { 'sheet-metal': 10, rope: 10, 'wood-plank': 5 }, // ✨ owner, 2026-07-07
        storage: 200, // no housing (owner, 2026-07-04)
      },
    ],
  },
  // each Simple Dwelling houses +8 (✨ owner, 2026-07-03; was 5)
  dwelling: { type: 'dwelling', category: 'houses', footprint: 2, caps: [1, 3], cost: { mineral: 20, mechanical: 10 }, tiers: [{ name: 'Simple Dwelling', maxHealth: 200, housing: 8 }] },
  // Small Farm — T1 feeds +4 population (✨ owner, 2026-07-03), T2 feeds +7 (owner, 2026-07-04,
  // from a canonical panel). T2 maxHealth/cost/gate provisional (mirrors the other T2 steps —
  // ~2× health, Town-Center-gated) until a Details capture pins them.
  farm: {
    type: 'farm', category: 'farms', footprint: 2, caps: [1, 5], cost: { biological: 20, mineral: 10 },
    tiers: [
      { name: 'Small Farm', maxHealth: 300, food: 4 },
      { name: 'Small Farm', maxHealth: 600, food: 7, cost: { biological: 60, mineral: 30 }, requires: [{ building: 'townhall', tier: 2 }] },
    ],
  },
  well: {
    type: 'well',
    category: 'water-reserves',
    footprint: 4,
    caps: [1, 1], // the OASIS — unique at every tier; repaired from tier 0, upgrades T1→T2, never two
    tiers: [
      { name: 'Well of Hope', maxHealth: 400, housing: 25, food: 25, water: 25, storage: 100 },
      // Spring of Life (T2): health 1360, 18 colonists, cost 200·100·100, needs Tech Excavation +
      // Tier-2 Town Hall. housing/food/water/storage still estimated.
      {
        name: 'Spring of Life', maxHealth: 1360, colonistsRequired: 18,
        cost: { biological: 200, mineral: 100, mechanical: 100 },
        requires: [{ tech: 'Excavation' }, { building: 'townhall', tier: 2 }],
        housing: 50, food: 50, water: 50, storage: 200,
      },
    ],
  },
  // Auxiliary Well (Water Reserves): cost 50·50·50; completing it needs 1 Car Battery part (✨ owner,
  // 2026-07-04, lowered from 2 — the wrecked car still yields 2, so it now covers BOTH aux wells the
  // cap allows). Shows on the "needs these parts to finish" blue-✓ panel. 'car-battery' = icon-part-car-battery.png.
  auxwell: { type: 'auxwell', category: 'water-reserves', footprint: 2, caps: [1, 2], cost: { biological: 50, mineral: 50, mechanical: 50 }, completionParts: { 'car-battery': 1 }, tiers: [{ name: 'Auxiliary Well', maxHealth: 300, water: 15, storage: 100 }] }, // +15 water production (owner, 2026-07-03)
  // Simple Storehouse: 2×2, Storage. Cost 17·17·17 + gated behind a Tier-1 refinery ("can't build
  // storage until your first refinery exists") — modelled as needing any Tier-1 production building.
  storehouse: { type: 'storehouse', category: 'storage', footprint: 2, caps: [1, 1], cost: { biological: 17, mineral: 17, mechanical: 17 }, requires: [{ category: 'production', tier: 1 }], tiers: [{ name: 'Storehouse', maxHealth: 300 }] },
  mill: { type: 'mill', category: 'production', footprint: 2, caps: [1, 1], tiers: [{ name: 'Small Mill', maxHealth: 300 }] },
  // the Mill's mineral twin ("Mill = biological, Mine = mineral" — dedicated producers per resource)
  mine: { type: 'mine', category: 'production', footprint: 2, caps: [1, 1], tiers: [{ name: 'Small Mine', maxHealth: 300 }] },
  // the mechanical producer (the canonical "Mechanics workshop"; ✨ ours is the Forge — owner art, 2026-07-04)
  forge: { type: 'forge', category: 'production', footprint: 2, caps: [1, 1], tiers: [{ name: 'Forge', maxHealth: 300 }] },
  tower: { type: 'tower', category: 'defense', footprint: 2, caps: [1, 6], cost: { mechanical: 50 }, tiers: [{ name: 'Stone Tower', maxHealth: 500, colonistsRequired: 5 }] }, // TH-1 cap provisional; 5-crew (owner, 2026-07-04)
  // Radio Transmitter: cap 1 at TH-1 (confirmed). Cost 0·20·30 bio·mineral·mechanical. Function (comms/recruitment?) TBD.
  radio: { type: 'radio', category: 'comms', footprint: 2, caps: [1, 1], cost: { mineral: 20, mechanical: 30 }, tiers: [{ name: 'Radio Transmitter', maxHealth: 300 }] },
  // Road is a painted 1×1 tile, not a placed sprite — but its count obeys the same Town-Hall-tier cap.
  road: { type: 'road', category: 'roads', footprint: 1, caps: [1, 100], tiers: [{ name: 'Road', maxHealth: 200 }] },
  // Martial Hall (Barracks): 4×4, cap 1/1, cost 25·25·25 (owner). Gates troops deployed per wave.
  // maxHealth + armor TBD (no Details panel captured) — 1000 placeholder, matching the 4×4 Town Hall.
  // T2 ✨ OURS (art delivered 2026-07-04): stats mirror the Town Hall's T1→T2 step; gated on the Town
  // Center like the well's T2. 5-crew on both tiers — Town-Hall-scale 4×4 (owner's TH/Tower crew rule).
  martial: {
    type: 'martial', category: 'barracks', footprint: 4, caps: [1, 1],
    cost: { biological: 25, mineral: 25, mechanical: 25 },
    tiers: [
      { name: 'Martial Hall', maxHealth: 1000, colonistsRequired: 5 },
      { name: 'Martial Hall', maxHealth: 2000, colonistsRequired: 5, cost: { biological: 100, mineral: 100, mechanical: 100 }, requires: [{ building: 'townhall', tier: 2 }] },
    ],
  },
};

export function isBuildingType(s: string): s is BuildingType {
  return Object.prototype.hasOwnProperty.call(BUILDINGS, s);
}

/** Clamp a tier to a building's valid range and return its data. */
export function tierDef(type: BuildingType, tier: number): TierDef {
  const tiers = BUILDINGS[type].tiers;
  const i = Math.min(Math.max(Math.trunc(tier), 1), tiers.length) - 1;
  return tiers[i]!;
}
export const maxTier = (type: BuildingType): number => BUILDINGS[type].tiers.length;
export const buildingName = (type: BuildingType, tier: number): string => tierDef(type, tier).name;
/** The store/cap category this building belongs to. */
export const buildingCategory = (type: BuildingType): BuildingCategory => BUILDINGS[type].category;
/** Prerequisite buildings that must exist before this one can be placed (empty = none). */
export const buildingRequirements = (type: BuildingType): readonly BuildReq[] => BUILDINGS[type].requires ?? [];
/** Salvage parts required to finish this building on the blue ✓ (empty = none). */
export const buildingCompletionParts = (type: BuildingType): ItemCost => BUILDINGS[type].completionParts ?? {};
/** Salvage parts the UPGRADE to `tier` consumes, on top of the tier's resource cost (empty = none). */
export const tierCompletionParts = (type: BuildingType, tier: number): ItemCost => tierDef(type, tier).completionParts ?? {};
/** Every completion part a building at `tier` has consumed to get there: the T1 build bill +
 *  each upgrade bill (tiers 2..tier) — used to fully refund parts on recycle. */
export function completionPartsThroughTier(type: BuildingType, tier: number): ItemCost {
  const total: Record<string, number> = { ...buildingCompletionParts(type) };
  for (let t = 2; t <= tier; t++) for (const [id, qty] of Object.entries(tierCompletionParts(type, t))) total[id] = (total[id] ?? 0) + qty;
  return total;
}
export const buildingMaxHealth = (type: BuildingType, tier: number): number => tierDef(type, tier).maxHealth;
/** Population caps this building contributes at the given tier (0 if none). */
export const buildingHousing = (type: BuildingType, tier: number): number => tierDef(type, tier).housing ?? 0;
export const buildingFood = (type: BuildingType, tier: number): number => tierDef(type, tier).food ?? 0;
export const buildingWater = (type: BuildingType, tier: number): number => tierDef(type, tier).water ?? 0;
/** Storage this building adds to each resource cap at the given tier (0 if none). */
export const buildingStorage = (type: BuildingType, tier: number): number => tierDef(type, tier).storage ?? 0;
/**
 * How many of this building a player may have, given their Town Hall tier (0 = none built).
 * No Town Hall → 1 for everything; otherwise the per-tier cap, clamped to the last known entry.
 */
export const buildingCap = (type: BuildingType, townhallTier: number): number => {
  const caps = BUILDINGS[type].caps;
  const i = Math.min(Math.max(Math.trunc(townhallTier), 0), caps.length - 1);
  return caps[i]!;
};
/** Resource cost to build this type (empty = free). */
export const buildingCost = (type: BuildingType): BuildCost => BUILDINGS[type].cost ?? {};

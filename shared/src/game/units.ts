/**
 * Unit catalog — the combat counterpart to BUILDINGS. Units are grouped into CATEGORIES (lines);
 * each line has named TIERS, exactly like a building's `tiers`, so tiering a unit up renames it,
 * re-arts it and rescales its stats (e.g. Scout → … → Knife Fighter). Shared by the client (render)
 * and the server (the deterministic combat sim).
 *
 * NUMBERS are canonical reference values where defined.
 * Combat stats (damage/health/fireRate/armor/armorPen/pop) are stored raw; the two *spatial* stats
 * (speed, range) are also raw and mapped into our tile grid by the helpers at the bottom.
 *
 * TIER-8 CALIBRATION POINTS (full reference stat sheets): Ghost
 * 62dmg/96rng/2ps/290hp/21ar/3200spd · Destroyer 61/1(melee)/0.5/540/56/1860 · Sharpshooter
 * 120/192/0.66/340/13/1504 · Engineers 190/176/0.33/225/5/1650 · Regular(splash) 62/128/1.25/
 * 370/19/1504. Costs are resource-differentiated (80 bio | 80 water | 80 mech | mixed), train
 * 1:10 each. Anchor high-tier curves to these when the lines grow past the tutorial tiers.
 *
 * Damage model:  perHit = max(1, damage − max(0, targetArmor − armorPen)),  fired fireRate×/sec.
 */
import type { BuildCost } from './catalog';

/** Item-gate: crafted parts (by id) a unit needs to train, e.g. { 'sheet-metal': 4, knife: 1 }. */
export type ItemGate = Readonly<Record<string, number>>;

export interface UnitStats {
  readonly damage: number;
  readonly health: number;
  readonly speed: number; // original scale (~1000–3000); melee fast, ranged slow. → tiles/sec via speedTilesPerSec
  readonly range: number; // original scale (1 = melee, ~190–220 = ranged). → tiles via rangeTiles
  readonly fireRate: number; // attacks per second
  readonly armor: number; // 0 = "Unarmored"
  readonly armorPen: number; // cancels up to this much of the target's armor
  readonly populationNeeded: number; // draws on the shared housing/food/water pool (soldiers ARE colonists)
}

/** One tier (level) of a unit line: its name/art + stats + what one costs to train. */
export interface UnitTierDef {
  readonly name: string;
  readonly desc: string;
  readonly stats: UnitStats;
  readonly cost: BuildCost; // arbitrary per-unit resource mix (NOT category-keyed), same shape as buildings
  readonly trainSeconds: number;
  readonly requires?: ItemGate; // optional crafted-part gate (higher tiers)
}

/** Categories confirmed so far. Add lines as their groupings are confirmed. */
export type UnitCategory = 'skirmisher' | 'brawler' | 'archer';

export interface UnitLineDef {
  readonly category: UnitCategory;
  readonly tiers: readonly UnitTierDef[]; // tier 1 = index 0
}

export const UNITS: Record<UnitCategory, UnitLineDef> = {
  // "Scout is the level 1 of the Knife Fighter" — fast melee swarm that tiers into the armored Knife.
  skirmisher: {
    category: 'skirmisher',
    tiers: [
      {
        name: 'Scout',
        desc: 'Fast melee that excel when used in large numbers.',
        stats: { damage: 6, health: 28, speed: 2650, range: 1, fireRate: 2, armor: 0, armorPen: 0, populationNeeded: 1 },
        cost: { biological: 10 },
        trainSeconds: 1,
      },
      // … intermediate tiers TBD …
      {
        name: 'Knife Fighter',
        desc: 'Fast melee that trade ranged weapons for armor.',
        stats: { damage: 21, health: 140, speed: 2650, range: 1, fireRate: 0.5, armor: 21, armorPen: 0, populationNeeded: 1 },
        cost: { gold: 20 }, // TODO: real resource mix (the 20g is the premium instant-buy from the blueprint screen)
        trainSeconds: 1, // TODO
        requires: { 'sheet-metal': 4, knife: 1 },
      },
    ],
  },
  // Clubber — slow tanky melee that soaks damage (gains "some armor" at higher tiers). Higher tiers TBD.
  brawler: {
    category: 'brawler',
    tiers: [
      {
        name: 'Clubber',
        desc: 'Fast and tough melee with some armor. Excel at soaking damage.',
        stats: { damage: 9, health: 42, speed: 1860, range: 1, fireRate: 0.5, armor: 0, armorPen: 0, populationNeeded: 1 },
        cost: { mineral: 10 },
        trainSeconds: 1,
      },
    ],
  },
  // ⚠️ TENTATIVE grouping — confirm which ranged units belong to "archer" and in what tier order.
  archer: {
    category: 'archer',
    tiers: [
      {
        name: 'Spearman',
        desc: 'Basic ranged — tosses sharpened spears short distances.',
        stats: { damage: 22, health: 55, speed: 1504, range: 192, fireRate: 1.5, armor: 0, armorPen: 0, populationNeeded: 1 },
        cost: { gold: 20 }, // TODO: real resource mix
        trainSeconds: 1, // TODO
        requires: { 'sheet-metal': 4, knife: 1 },
      },
      {
        name: 'Longbowman',
        desc: 'Fires farther and harder than the standard bowman, but is slower.',
        stats: { damage: 38, health: 85, speed: 1350, range: 216, fireRate: 2, armor: 3, armorPen: 0, populationNeeded: 1 },
        cost: { gold: 20 }, // TODO
        trainSeconds: 1, // TODO
        requires: { 'wood-plank': 1, 'fishing-wire': 1 }, // the "spool" part is Fishing Wire
      },
    ],
  },
};

/* ── PARKED until you confirm their line + tier (real stats recorded; not yet slotted) ──
 *  Striker   — fast HEAVY melee: dmg 75, hp 390, speed 2850, range 1, fire 3/s, armor 0, pop 1; gate { 'sheet-metal':4, 'bowling-ball':1 }
 *  (standard) Bowman — basic ranged the Longbowman upgrades from (stats unseen)
 */

// ── tier progression model (docs/DESIGN/unit-tier-scaling.md) ✨ — fitted to the verified T1 +
// T8 anchor sheets: power grows geometrically per tier, cost runs an octave over 7 tiers, and the
// IDENTITY stats (speed/range/fireRate) are frozen — tiering re-names and re-scales, never re-roles.
// Use projectTierStats() to fill tiers we have no sheet for; real numbers always replace it.

/** Per-tier growth factors. Line flavour: tank lines raise health toward 1.44 and lower damage
 *  toward 1.31; ranged/glass lines run ~1.30/1.27; the scout line is the balanced 1.40/1.40. */
export const TIER_GROWTH = { health: 1.4, damage: 1.33, cost: 1.35 } as const;
/** Armor share of health at high tier, by flavour (armor is tier-emergent: ~0 below tier 4). */
export const ARMOR_SHARE = { tank: 0.1, scout: 0.07, ranged: 0.04 } as const;

/** Project a tier-1 stat sheet up to `tier` with the fitted growth model (identity stats kept). */
export function projectTierStats(t1: UnitStats, tier: number, flavour: keyof typeof ARMOR_SHARE = 'scout', growth = TIER_GROWTH): UnitStats {
  const k = Math.max(0, tier - 1);
  const health = Math.round(t1.health * growth.health ** k);
  const armor = tier >= 4 ? Math.round(ARMOR_SHARE[flavour] * health) : t1.armor;
  return {
    ...t1,
    health,
    damage: Math.round(t1.damage * growth.damage ** k),
    armor,
  };
}
/** Project a tier-1 unit cost up to `tier` (×1.35/tier ≈ ×8 over 7 — stays in the home resource). */
export function projectTierCost(t1: BuildCost, tier: number): BuildCost {
  const f = TIER_GROWTH.cost ** Math.max(0, tier - 1);
  const out: { -readonly [K in keyof BuildCost]?: number } = {};
  for (const [k, v] of Object.entries(t1)) if (typeof v === 'number') out[k as keyof BuildCost] = Math.round(v * f);
  return out;
}

// engine mappings — the spatial stats live in original scale; convert to our 24×24 tile grid here.
const SPEED_PER_TILE_SEC = 2000; // speed/2000 ≈ tiles/sec — a watchable march (Scout 2650 → ~1.3 t/s). TUNABLE placeholder; no calibrated speed scale yet.
const RANGE_PER_TILE = 64; // range/64 ≈ tiles (1 → melee/adjacent; 192 → 3; 216 → 3.4)
export const speedTilesPerSec = (s: UnitStats): number => s.speed / SPEED_PER_TILE_SEC;
export const rangeTiles = (s: UnitStats): number => (s.range <= 1 ? 1 : s.range / RANGE_PER_TILE);

/** Clamp a tier to a line's range and return it (tier 1 = first). */
export const unitTier = (cat: UnitCategory, tier: number): UnitTierDef => {
  const tiers = UNITS[cat].tiers;
  return tiers[Math.min(Math.max(Math.trunc(tier), 1), tiers.length) - 1]!;
};
export const unitName = (cat: UnitCategory, tier: number): string => unitTier(cat, tier).name;
export const unitStats = (cat: UnitCategory, tier: number): UnitStats => unitTier(cat, tier).stats;
/** Damage one hit deals to a target with `targetArmor`, given the attacker's stats. */
export const damagePerHit = (atk: UnitStats, targetArmor: number): number =>
  Math.max(1, atk.damage - Math.max(0, targetArmor - atk.armorPen));
/** Sustained DPS of `atk` against `targetArmor` (perHit × fireRate). */
export const unitDps = (atk: UnitStats, targetArmor: number): number => damagePerHit(atk, targetArmor) * atk.fireRate;

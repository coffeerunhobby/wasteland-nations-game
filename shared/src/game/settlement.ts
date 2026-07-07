import type { BuildingType } from './catalog';
import { BUILDINGS, buildingMaxHealth, buildingCap, maxTier } from './catalog';

/**
 * Authoritative settlement model + pure, immutable rules. Every mutation returns a NEW settlement,
 * so the same inputs always yield the same result — the server owns the truth and the client uses
 * the exact same functions for optimistic placement (they can never disagree on the rules).
 */
export interface PlacedBuilding {
  readonly id: string;
  readonly type: BuildingType;
  readonly gx: number;
  readonly gy: number;
  readonly tier: number;
  readonly health: number;
}
export interface Road {
  readonly gx: number;
  readonly gy: number;
  // No orientation: roads auto-tile from their neighbours (see client RoadLayer).
}
export interface Settlement {
  readonly cols: number;
  readonly rows: number;
  readonly buildings: readonly PlacedBuilding[];
  readonly roads: readonly Road[];
}

export function createSettlement(cols = 24, rows = 24): Settlement {
  return { cols, rows, buildings: [], roads: [] };
}

const cellKey = (gx: number, gy: number): string => `${gx},${gy}`;

function footprintCells(gx: number, gy: number, n: number): Array<[number, number]> {
  const cells: Array<[number, number]> = [];
  for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) cells.push([gx + dx, gy + dy]);
  return cells;
}

/** Every cell occupied by a building footprint or a road. */
export function occupiedCells(s: Settlement): Set<string> {
  const set = new Set<string>();
  for (const b of s.buildings) {
    for (const [x, y] of footprintCells(b.gx, b.gy, BUILDINGS[b.type].footprint)) set.add(cellKey(x, y));
  }
  for (const r of s.roads) set.add(cellKey(r.gx, r.gy));
  return set;
}

export function inBounds(s: Settlement, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < s.cols && y < s.rows;
}

/** Tier of the settlement's Town Hall (0 = none) — drives every building's cap. */
export function townhallTier(s: Settlement): number {
  return s.buildings.reduce((t, b) => (b.type === 'townhall' ? Math.max(t, b.tier) : t), 0);
}

export function canPlaceBuilding(s: Settlement, type: BuildingType, gx: number, gy: number): boolean {
  if (s.buildings.filter((b) => b.type === type).length >= buildingCap(type, townhallTier(s))) return false; // at cap (scales with Town Hall tier)
  const n = BUILDINGS[type].footprint;
  const occ = occupiedCells(s);
  for (const [x, y] of footprintCells(gx, gy, n)) {
    if (!inBounds(s, x, y) || occ.has(cellKey(x, y))) return false;
  }
  return true;
}

export function canPlaceRoad(s: Settlement, gx: number, gy: number): boolean {
  return inBounds(s, gx, gy) && !occupiedCells(s).has(cellKey(gx, gy));
}

/** The building whose footprint covers cell (gx,gy), or null. */
export function buildingAt(s: Settlement, gx: number, gy: number): PlacedBuilding | null {
  for (const b of s.buildings) {
    const n = BUILDINGS[b.type].footprint;
    if (gx >= b.gx && gx < b.gx + n && gy >= b.gy && gy < b.gy + n) return b;
  }
  return null;
}

// --- mutations: return a NEW settlement (immutable, deterministic) ---

export function placeBuilding(s: Settlement, b: PlacedBuilding): Settlement {
  return { ...s, buildings: [...s.buildings, b] };
}

export function placeRoad(s: Settlement, r: Road): Settlement {
  // one road per cell — replace any existing road on that cell
  const roads = s.roads.filter((x) => !(x.gx === r.gx && x.gy === r.gy));
  return { ...s, roads: [...roads, r] };
}

/** Remove the road on the cell, else the building covering it; no-op if empty. */
export function removeAt(s: Settlement, gx: number, gy: number): Settlement {
  const key = cellKey(gx, gy);
  if (s.roads.some((r) => cellKey(r.gx, r.gy) === key)) {
    return { ...s, roads: s.roads.filter((r) => cellKey(r.gx, r.gy) !== key) };
  }
  const b = buildingAt(s, gx, gy);
  if (b) return { ...s, buildings: s.buildings.filter((x) => x.id !== b.id) };
  return s;
}

/** Can this building be upgraded (has a higher tier)? */
export const canUpgrade = (b: PlacedBuilding): boolean => b.tier < maxTier(b.type);

/** Bump a building to the next tier (full health at the new tier). No-op at max tier. */
export function upgradeBuilding(s: Settlement, id: string): Settlement {
  return {
    ...s,
    buildings: s.buildings.map((b) => {
      if (b.id !== id || !canUpgrade(b)) return b;
      const tier = b.tier + 1;
      return { ...b, tier, health: buildingMaxHealth(b.type, tier) };
    }),
  };
}

/** Apply damage; a building at ≤0 health is destroyed (removed). */
export function damageBuilding(s: Settlement, id: string, amount: number): Settlement {
  return {
    ...s,
    buildings: s.buildings.flatMap((b) => {
      if (b.id !== id) return [b];
      const health = b.health - Math.max(0, amount);
      return health <= 0 ? [] : [{ ...b, health }];
    }),
  };
}

/** Restore a building to full health for its current tier. */
export function repairBuilding(s: Settlement, id: string): Settlement {
  return {
    ...s,
    buildings: s.buildings.map((b) => (b.id === id ? { ...b, health: buildingMaxHealth(b.type, b.tier) } : b)),
  };
}

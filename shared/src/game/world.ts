/**
 * World map — geodesic hex index (see docs/ADR/0003-world-map-geodesic-hex-indexing.md).
 *
 * The INDEX is the world; every visual (globe, region map, tactical iso) is just a camera over it.
 * We wrap Uber's H3 (`h3-js`, aperture-7, 16 resolutions) behind a small game-facing API so the rest
 * of the codebase never touches raw H3 or icosahedral math. A `WorldCell` (an H3 index string) is a
 * stable, permanent address — expansion REFINES a cell into 7 children, it never resizes or reshuffles.
 *
 * The 12 pentagons are inherited defects of ANY spherical hex grid — they persist at every resolution
 * (always exactly 12) and have 5 neighbours / 6 children instead of 6 / 7. We surface `isPentagonCell`
 * so callers can keep player land off them (oceans / dead zones / anomalies) and guard ring math.
 */
import {
  getResolution, isPentagon, latLngToCell, cellToLatLng, cellToBoundary,
  cellToParent, cellToCenterChild, cellToChildren, cellToChildPos,
  gridDisk, gridDistance, getNumCells, getPentagons,
  cellToLocalIj as h3ToLocalIj, localIjToCell as h3FromLocalIj,
} from 'h3-js';

/** A stable world address — an H3 cell index (canonical lowercase hex string). Permanent DB key. */
export type WorldCell = string;

/** Our resolution slice → game scale (H3 has res 0–15; these are tunable labels, ADR-0003 §Model). */
export const WORLD_RES = {
  continent: 0,     // H3 base cells (122 total, incl. the 12 pentagons)
  region: 1,        // launch-world regions
  area: 2,          // a region resolves as it fills
  neighbourhood: 3, // matchmaking pools
  site: 4,          // the tile a base / camp / POI sits on
} as const;
export type WorldScale = keyof typeof WORLD_RES;

/** How many cells exist at a resolution (`baseCells · 7^res`, minus pentagon shortfall) — capacity. */
export const cellCapacity = (res: number): number => getNumCells(res);

/** Resolution (0–15) of a cell. */
export const cellResolution = (cell: WorldCell): number => getResolution(cell);
/** Is this one of the 12 pentagons? (special neighbour/child rules — keep player land off these.) */
export const isPentagonCell = (cell: WorldCell): boolean => isPentagon(cell);
/** The 12 pentagon cells at a resolution — reserve these for oceans / dead zones / anomalies so no
 *  normal player base is ever assigned to one (ADR-0003). There are always exactly 12, at every res. */
export const worldPentagons = (res: number): WorldCell[] => getPentagons(res);

/** The cell containing a lat/lng at a resolution (for seeding a world from geography). */
export const cellAt = (lat: number, lng: number, res: number): WorldCell => latLngToCell(lat, lng, res);
/** Cell centre as {lat,lng} — where the globe/region camera points it. */
export const cellCenter = (cell: WorldCell): { lat: number; lng: number } => {
  const [lat, lng] = cellToLatLng(cell);
  return { lat, lng };
};
/** Cell outline as [lat,lng] vertices (5 for a pentagon, 6 otherwise) — for drawing the cell. */
export const cellBoundary = (cell: WorldCell): [number, number][] => cellToBoundary(cell) as [number, number][];

// ── the hierarchy: refine DOWN for detail, lift UP for grouping (ADR-0003 §Cross-resolution) ──

/** Parent cell one level coarser (or at `res`). Membership is permanent — a refined base still
 *  belongs to its parent region for alliances/leaderboards/faction control. */
export const parentCell = (cell: WorldCell, res = cellResolution(cell) - 1): WorldCell =>
  cellToParent(cell, Math.max(0, res));

/** The CENTER child one level finer (or at `res`). This is where an incumbent "stays" when the world
 *  resolves — expansion is a refinement, so nobody is moved (ADR-0003 §Decision.3). */
export const centerChild = (cell: WorldCell, res = cellResolution(cell) + 1): WorldCell =>
  cellToCenterChild(cell, res);

/** All children one level finer (or at `res`): 7 for a hex, 6 for a pentagon. The incumbent takes the
 *  center child; nearby entities map deterministically into the rest. */
export const childCells = (cell: WorldCell, res = cellResolution(cell) + 1): WorldCell[] =>
  cellToChildren(cell, res);

/** This cell's index (0..6) within its immediate parent — for a human "A/3/6" style address path. */
export const childIndex = (cell: WorldCell): number =>
  cellToChildPos(cell, Math.max(0, cellResolution(cell) - 1));

/** Ancestor chain from `toRes` (coarse) down to the cell — the full hierarchical address path. */
export const cellPath = (cell: WorldCell, toRes = 0): WorldCell[] => {
  const path: WorldCell[] = [];
  for (let r = Math.max(0, toRes); r <= cellResolution(cell); r++) path.push(parentCell(cell, r));
  return path;
};

// ── local flat projection: flatten a nearby patch of the sphere to an integer hex grid (region map) ──

/** Local integer hex coordinates on the flat region plane. */
export interface LocalIj { readonly i: number; readonly j: number; }

/** Flatten `cell` onto the flat local grid around `center` (both same res) → integer (i,j). This is the
 *  tangent-plane projection the region map uses to place bases: nearby cells get nearby (i,j), so the
 *  view can lay them out as a normal flat hex field and the sphere never shows. Returns null across a
 *  pentagon / too far to flatten (H3 can't) — we keep player land away from those (ADR-0003). */
export const cellToLocalIj = (center: WorldCell, cell: WorldCell): LocalIj | null => {
  try { return h3ToLocalIj(center, cell); } catch { return null; }
};
/** Inverse of {@link cellToLocalIj}: the cell at local (i,j) around `center` — for turning a map click
 *  back into a cell address. Null if that (i,j) has no valid cell (off-grid / pentagon seam). */
export const localIjToCell = (center: WorldCell, ij: LocalIj): WorldCell | null => {
  try { return h3FromLocalIj(center, ij); } catch { return null; }
};

/** Local (i,j) with `center` itself at the ORIGIN (0,0) — what the region map wants (home in the
 *  middle). H3's raw IJ frame has an arbitrary base offset, so we subtract the centre's own IJ. */
export const localIjRelative = (center: WorldCell, cell: WorldCell): LocalIj | null => {
  const o = cellToLocalIj(center, center);
  const c = cellToLocalIj(center, cell);
  return o && c ? { i: c.i - o.i, j: c.j - o.j } : null;
};
/** Inverse: the cell at relative (i,j) around `center` (0,0 = centre). For a map click → cell. */
export const relativeIjToCell = (center: WorldCell, rel: LocalIj): WorldCell | null => {
  const o = cellToLocalIj(center, center);
  return o ? localIjToCell(center, { i: o.i + rel.i, j: o.j + rel.j }) : null;
};

// ── proximity: rings + cross-level distance (matchmaking, raid range, territory) ──

/** All cells within `k` steps (a filled hex disk, includes `cell`). "Give me bases within k hexes." */
export const cellsWithin = (cell: WorldCell, k: number): WorldCell[] => gridDisk(cell, k);

/** The coarsest common resolution of two cells — where cross-level distance is measured. */
export const commonResolution = (a: WorldCell, b: WorldCell): number =>
  Math.min(cellResolution(a), cellResolution(b));

/** Grid distance between two cells, lifting both to their common resolution first so a res-2 base and
 *  a res-4 base still have a well-defined proximity. Returns -1 if H3 can't measure it (too far / a
 *  path across a pentagon) — callers treat that as "not nearby". */
export const cellDistance = (a: WorldCell, b: WorldCell): number => {
  const r = commonResolution(a, b);
  const ca = cellResolution(a) > r ? parentCell(a, r) : a;
  const cb = cellResolution(b) > r ? parentCell(b, r) : b;
  try {
    return gridDistance(ca, cb);
  } catch {
    return -1; // uncomparable (H3 throws across pentagons / very long paths)
  }
};

/** Are two cells within `k` of each other (cross-level safe)? For matchmaking / raid-range checks. */
export const cellsAreNear = (a: WorldCell, b: WorldCell, k: number): boolean => {
  const d = cellDistance(a, b);
  return d >= 0 && d <= k;
};

// ── Postgres mapping: a cell IS a 64-bit int; h3-js just gives it as hex to dodge JS's 2^53 float
// limit. Store it as BIGINT — H3 reserves the top bit (=0), so every cell fits signed 64-bit and stays
// positive. NEVER route a cell through a JS `number`; use BigInt or the hex string. ──

/** H3 cell → its 64-bit integer value, for a Postgres `BIGINT` column (or `h3index` with the h3-pg ext). */
export const cellToBigInt = (cell: WorldCell): bigint => BigInt('0x' + cell);
/** A 64-bit id (e.g. a BIGINT read back from Postgres) → the canonical H3 cell string. node-postgres
 *  returns BIGINT as a decimal string, so from a row: `bigIntToCell(BigInt(row.cell))`. */
export const bigIntToCell = (id: bigint): WorldCell => id.toString(16);

// ── addressing across worlds: an address is `planet:cell` (multi-planet is just a namespace) ──

/** Format a full world address, e.g. `earthlike-01:8f2830828052d25`. */
export const formatAddress = (planet: string, cell: WorldCell): string => `${planet}:${cell}`;
/** Parse `planet:cell` back into its parts (cell may itself contain no colon). */
export const parseAddress = (address: string): { planet: string; cell: WorldCell } => {
  const i = address.indexOf(':');
  return i < 0 ? { planet: '', cell: address } : { planet: address.slice(0, i), cell: address.slice(i + 1) };
};

// ── terrain biomes: what a cell LOOKS like on the region map (owner reference, 2026-07-02 — a hex
// field of named wasteland biomes). Terrain is DERIVED from the cell id (FNV-1a hash → weighted
// pick), so it's deterministic on any machine, needs no storage, and never changes under a player. ──

export interface TerrainDef {
  readonly id: string;
  readonly name: string;
  readonly weight: number; // relative frequency (common biomes high, landmarks low)
}

/** The wasteland biome set (owner reference + delivered tile art): commons fill the field,
 *  landmarks punctuate it. */
export const TERRAINS: readonly TerrainDef[] = [
  { id: 'desert', name: 'Desert', weight: 6 },
  { id: 'sand-dunes', name: 'Sand Dunes', weight: 6 },
  { id: 'rock-desert', name: 'Rock Desert', weight: 6 },
  { id: 'arid-steppe', name: 'Arid Steppe', weight: 5 },
  { id: 'wasteland', name: 'Wasteland', weight: 5 },
  { id: 'scrubland', name: 'Scrubland', weight: 4 }, // scrub-dotted flats
  { id: 'hardpan', name: 'Hardpan', weight: 3 }, // baked clay plain, dried drainage veins
  { id: 'boulder-field', name: 'Boulder Field', weight: 3 }, // banded rocky outcrops
  { id: 'craters', name: 'Craters', weight: 3 },
  { id: 'salt-flats', name: 'Salt Flats', weight: 2 },
  { id: 'scorched-plains', name: 'Scorched Plains', weight: 2 },
  { id: 'ash-plains', name: 'Ash Plains', weight: 2 },
  { id: 'badlands', name: 'Badlands', weight: 2 },
  { id: 'toxic-bogs', name: 'Toxic Bogs', weight: 1 },
  { id: 'destroyed-city', name: 'Destroyed City', weight: 1 },
  { id: 'abandoned-town', name: 'Abandoned Town', weight: 1 },
];
const TERRAIN_TOTAL = TERRAINS.reduce((s, t) => s + t.weight, 0);

/** The biome a cell wears on the region map — a deterministic weighted pick from its id. */
export function cellTerrain(cell: WorldCell): TerrainDef {
  let h = 0x811c9dc5;
  for (let i = 0; i < cell.length; i++) h = Math.imul(h ^ cell.charCodeAt(i), 0x01000193) >>> 0;
  let r = h % TERRAIN_TOTAL;
  for (const t of TERRAINS) {
    r -= t.weight;
    if (r < 0) return t;
  }
  return TERRAINS[0]!;
}

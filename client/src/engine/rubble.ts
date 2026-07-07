import type { WorldObject } from './ObjectLayer';

/**
 * The wasteland the colony is carved out of: before you clear it, the map is buried under rubble.
 * Each KIND is a sprite + its footprint + how many to scatter. Designed for mixed sizes — 1×1 debris
 * tiles now, plus 2×2 / 3×3 / 4×4 destroyed-building rubble as that art lands (stubs below).
 */
export interface RubbleKind {
  key: string; // SPRITES key (e.g. 'rubble-02'; later 'rubble-bld-2x2')
  n: number; // footprint size in cells (1 = single iso tile, 2 = 2×2 ruin, …)
  count: number; // how many of this kind to place when filling the map
  colonists: number; // workers a scavenge job reserves (0 = anyone, instant-ish)
  seconds: number; // scavenge duration
}

/** Every scavenge job needs a real crew: no rubble can be cleared with fewer than this many colonists. */
export const MIN_SCAVENGE_COLONISTS = 5;

/** Scavenge cost (colonists + seconds) for a rubble sprite key. Colonists are floored at
 * {@link MIN_SCAVENGE_COLONISTS} — bigger footprints cost more, but nothing clears with fewer than 5. */
export function scavengeCost(key: string): { colonists: number; seconds: number } {
  const k = RUBBLE_FIELD.find((r) => r.key === key);
  return { colonists: Math.max(MIN_SCAVENGE_COLONISTS, k?.colonists ?? 0), seconds: k?.seconds ?? 1 };
}

/** Salvage RNG range per resource for a 1×1 piece (matches the canonical ≈ +1..+8). Bigger footprints
 * scale by area (n²). Independent roll per resource. */
const SALVAGE_MIN = 1;
const SALVAGE_MAX = 8;

/** Stateless 0..1 hash of a cell (+salt) — deterministic so a given map/seed replays identically. */
function yhash(x: number, y: number, salt: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Salvage payout when a piece is fully scavenged: a little of ALL THREE resources, each rolled
 * independently in [SALVAGE_MIN, SALVAGE_MAX] and scaled by footprint area. The roll is **seeded by
 * the piece's cell** — random-looking across the field, but reproducible (no Math.random).
 */
export function scavengeYield(key: string, gx: number, gy: number): { biological: number; mineral: number; mechanical: number } {
  const n = RUBBLE_FIELD.find((r) => r.key === key)?.n ?? 1;
  const span = SALVAGE_MAX - SALVAGE_MIN + 1;
  const roll = (salt: number): number => (SALVAGE_MIN + Math.floor(yhash(gx, gy, salt) * span)) * n * n;
  return { biological: roll(101), mineral: roll(202), mechanical: roll(303) };
}

/**
 * The starting field. Tune the counts freely — this is the single knob for how thick the wasteland
 * is. Larger footprints are placed first (they're harder to fit), then 1×1 debris fills the gaps.
 * 2×2 / 3×3 / 4×4 entries are stubbed until their art arrives (see requests/TODO.md).
 */
export const RUBBLE_FIELD: RubbleKind[] = [
  // common 1×1 debris — the ground fill. A clearing crew of 5 walks over: 5 colonists, 10s.
  // Salvage payout is RNG (a little of all three resources) per scavengeYield(), not per-kind.
  { key: 'rubble-01', n: 1, count: 52, colonists: 5, seconds: 10 },
  { key: 'rubble-02', n: 1, count: 52, colonists: 5, seconds: 10 },
  { key: 'rubble-03', n: 1, count: 44, colonists: 5, seconds: 10 },
  { key: 'rubble-04', n: 1, count: 36, colonists: 5, seconds: 10 },
  { key: 'rubble-05', n: 1, count: 36, colonists: 5, seconds: 10 }, // overgrown
  { key: 'rubble-07', n: 1, count: 44, colonists: 5, seconds: 10 },
  { key: 'rubble-08', n: 1, count: 36, colonists: 5, seconds: 10 }, // collapsed wall
  // rare landmark — the cistern/"tank" (tile-rubble-06). Heftier: 5 colonists, 1:00.
  { key: 'rubble-06', n: 1, count: 2, colonists: 5, seconds: 60 },
  // the wrecked car — a 2×2 quest landmark. count 0: the random scatter never places it; exactly one
  // is dropped deterministically west of the well (see IsoStage.fillRubble). 2×2 → ~4× salvage.
  { key: 'rubble-car-01', n: 2, count: 0, colonists: 20, seconds: 1200 },
  // the ruined church — a 2×2 quest landmark, placed deterministically north of the well (1 per map,
  // count 0 so the random scatter never adds it). Heftier to clear: 8 colonists, 2:00.
  { key: 'rubble-church-01', n: 2, count: 0, colonists: 20, seconds: 1200 },
  // the crashed airliner — a 4×4 quest landmark, placed deterministically (1 per map, count 0).
  // The biggest haul (n² = 16× salvage); heaviest to clear: 12 colonists, 3:00.
  { key: 'rubble-plane-01', n: 4, count: 0, colonists: 30, seconds: 1800 },
  // machinery wreckage (gears/motors/scrap) — a 5-strong crew, 20s.
  { key: 'machinery-01', n: 1, count: 10, colonists: 5, seconds: 20 },
  { key: 'machinery-02', n: 1, count: 10, colonists: 5, seconds: 20 },
  { key: 'machinery-03', n: 1, count: 10, colonists: 5, seconds: 20 },
  { key: 'machinery-04', n: 1, count: 10, colonists: 5, seconds: 20 },
  // THE SKYLINE — tall 2×2 high-rise ruins crowding the map's outer band (rubble.md §Skyline).
  // count 0: generateSkyline (@wn/shared) rings them deterministically outside the clearing — the
  // random scatter never places one. Clearing a dead tower is a serious job: 10 colonists / 3:00
  // (n² = 4× salvage — payout scales by footprint, not height).
  { key: 'building-highrise-ruin-2x2-a', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-highrise-ruin-2x2-b', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-highrise-ruin-2x2-c', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-highrise-ruin-2x2-d', n: 2, count: 0, colonists: 20, seconds: 1200 },
  // the squat battle-wreck set (kept in the catalog: it stood in for the skyline before the towers
  // landed, so a map saved that week may still carry one)
  { key: 'building-rubble-2x2-a', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-rubble-2x2-b', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-rubble-2x2-c', n: 2, count: 0, colonists: 20, seconds: 1200 },
  { key: 'building-rubble-2x2-d', n: 2, count: 0, colonists: 20, seconds: 1200 },
  // the big 4×4 collapsed frame — a gutted 3-storey shell (the field's heaviest generic clear:
  // 12 colonists / 6:00, n² = 16× salvage). Rare: the scatter places big footprints first, so the
  // two fit where the mid-band leaves room (fewer is fine on a packed map).
  // ONE scatters randomly (never overlapping the Town-Hall quest room — scatterRubble bigBlocked);
  // a second is AUTHORED at (14,2) in fillRubble (owner-placed 2026-07-03, after the random spot
  // softlocked the tutorial).
  { key: 'building-rubble-4x4', n: 4, count: 1, colonists: 30, seconds: 1800 },
  // 3×3 destroyed-building rubble — uncomment as the art arrives:
  // { key: 'rubble-bld-3x3', n: 3, count: 4, colonists: 2, seconds: 240 },
];

/** Deterministic PRNG (mulberry32) — same seed ⇒ same wasteland every load (no Math.random). */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fill a `cols × rows` grid with rubble objects per {@link RUBBLE_FIELD}. Keeps footprints in bounds,
 * non-overlapping, and clear of `blocked` cells (keys `"gx,gy"` — e.g. the OASIS well + its margin).
 * `bigBlocked` cells additionally refuse pieces with n > 1: quest zones the tutorial must clear with
 * its 5 founders can hold 1×1 debris (5-colonist jobs) but never a heavy multi-cell piece — a 4×4
 * frame (12 colonists) overlapping the Town-Hall room softlocked the questline (owner, 2026-07-03).
 * Deterministic for a given `seed`. Returns plain sprite WorldObjects ready to push into the layer.
 */
export function scatterRubble(cols: number, rows: number, blocked: Set<string>, seed = 0x5b1a, bigBlocked?: ReadonlySet<string>): (WorldObject & { kind: 'sprite' })[] {
  const rand = makeRng(seed);
  const taken = new Set(blocked);
  const out: (WorldObject & { kind: 'sprite' })[] = [];
  const key = (x: number, y: number): string => `${x},${y}`;
  const fits = (gx: number, gy: number, n: number): boolean => {
    if (gx < 0 || gy < 0 || gx + n > cols || gy + n > rows) return false;
    for (let x = gx; x < gx + n; x++) for (let y = gy; y < gy + n; y++) {
      if (taken.has(key(x, y))) return false;
      if (n > 1 && bigBlocked?.has(key(x, y))) return false; // heavy piece in a founders-only quest zone
    }
    return true;
  };
  const occupy = (gx: number, gy: number, n: number): void => {
    for (let x = gx; x < gx + n; x++) for (let y = gy; y < gy + n; y++) taken.add(key(x, y));
  };
  // big footprints first (hardest to place), then 1×1 to backfill
  for (const kind of [...RUBBLE_FIELD].sort((a, b) => b.n - a.n)) {
    for (let placed = 0; placed < kind.count; placed++) {
      for (let tries = 0; tries < 50; tries++) {
        const gx = Math.floor(rand() * cols);
        const gy = Math.floor(rand() * rows);
        if (fits(gx, gy, kind.n)) {
          occupy(gx, gy, kind.n);
          out.push({ kind: 'sprite', type: kind.key, gx, gy });
          break; // placed this one
        }
      }
      // if 50 tries failed the field is effectively full for this size — move on
    }
  }
  return out;
}

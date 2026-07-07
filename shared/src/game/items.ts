/**
 * Item catalog — NAMED salvage parts (rope, sheet metal, a car battery…), the tactile layer over the
 * bulk resources. Spec: docs/MECHANICS/salvage.md. Items gate builds (`completionParts`) and unit
 * training (`ItemGate`); they come from scavenging rubble and from raid loot ("Dropped Parts").
 *
 * Ids are the canonical strings already used across the catalog/units tables; icons live at
 * client/public/sprites/icons/icon-part-<id>.png (64×64).
 */
import type { ItemCost } from './catalog';

export interface ItemDef {
  readonly id: string;
  readonly name: string;
  /** Icon is installed at sprites/icons/icon-part-<id>.png. False = art not yet delivered. */
  readonly hasIcon: boolean;
}

export const ITEMS: Record<string, ItemDef> = {
  rope: { id: 'rope', name: 'Rope', hasIcon: true },
  'sheet-metal': { id: 'sheet-metal', name: 'Sheet Metal', hasIcon: true },
  'car-battery': { id: 'car-battery', name: 'Car Battery', hasIcon: true },
  'wood-plank': { id: 'wood-plank', name: 'Wood Plank', hasIcon: true },
  'energy-cell': { id: 'energy-cell', name: 'Energy Cell', hasIcon: true },
  'water-filter': { id: 'water-filter', name: 'Water Filter', hasIcon: true },
  knife: { id: 'knife', name: 'Kitchen Knife', hasIcon: true }, // icon delivered as icon-part-kitchen-knife → installed under the id filename
  // inventory identifications (owner, 2026-07-03): the part we provisionally called "spool"
  // is the canonical FISHING WIRE; our "ceramic vase" is its EARTHEN POTTERY. Old save keys are
  // migrated on load (IsoStage.load PART_RENAMES).
  'fishing-wire': { id: 'fishing-wire', name: 'Fishing Wire', hasIcon: true },
  'bowling-ball': { id: 'bowling-ball', name: 'Bowling Ball', hasIcon: false },
  mug: { id: 'mug', name: 'Mug', hasIcon: true },
  'earthen-pottery': { id: 'earthen-pottery', name: 'Earthen Pottery', hasIcon: true },
  // icons delivered ahead of wiring (2026-07-02) — sources/consumers TBD (salvage.md §4).
  // "Worn Car Spring" is a canonical part name (reference data inventory).
  'worn-car-spring': { id: 'worn-car-spring', name: 'Worn Car Spring', hasIcon: true },
  'electric-motor': { id: 'electric-motor', name: 'Electric Motor', hasIcon: true },
  'old-tire': { id: 'old-tire', name: 'Old Tire', hasIcon: true },
};

export const isItemId = (s: string): boolean => Object.prototype.hasOwnProperty.call(ITEMS, s);
export const itemIconPath = (id: string): string => `/sprites/icons/icon-part-${id}.png`;

/** Possible drop SETS per town-map RUBBLE identity (salvage.md §2): each rubble kind has its own
 *  short list of provider sets, and a scavenged pile yields exactly ONE — picked deterministically
 *  from its cell ({@link rollDropSet}), so a map replays identically. rubble drops rope + sheet
 *  metal (owner); WHICH identity provides what is ✨ OURS (diegetic, tunable):
 *  debris = the pair · hut = planks · overgrown = fibre · cistern = filters · car = battery ·
 *  church = pre-war relics · plane = the rich haul · machinery = wire spools/metal. */
export const RUBBLE_DROP_SETS: Record<string, readonly ItemCost[]> = {
  default: [{ rope: 1 }, { 'sheet-metal': 1 }], // generic debris (rubble-01/02/03/07/08 + unlisted)
  'rubble-04': [{ 'wood-plank': 1 }, { rope: 1 }], // ruined hut — timber
  'rubble-05': [{ rope: 1 }], // overgrown mound — fibre
  'rubble-06': [{ 'water-filter': 1 }, { 'sheet-metal': 1 }], // cistern/tank
  // the wrecked car — THE battery source, and the map has exactly ONE (a placed landmark). Yields
  // 2× car-battery: enough to finish BOTH Auxiliary Wells the cap allows (1 battery each since
  // 2026-07-04). Fixed (not a variable set) so it can't soft-lock the water-storage build (salvage.md §2).
  'rubble-car-01': [{ 'car-battery': 2 }],
  'rubble-church-01': [{ 'earthen-pottery': 1 }, { 'wood-plank': 1 }], // pre-war relics
  'rubble-plane-01': [{ 'energy-cell': 1, 'sheet-metal': 1 }, { 'sheet-metal': 2, rope: 1 }], // the crash site — richest
  'machinery-01': [{ 'fishing-wire': 1 }, { 'sheet-metal': 1 }],
  'machinery-02': [{ 'fishing-wire': 1 }, { 'sheet-metal': 1 }],
  'machinery-03': [{ 'fishing-wire': 1 }, { 'sheet-metal': 1 }],
  'machinery-04': [{ 'fishing-wire': 1 }, { 'sheet-metal': 1 }],
};

/** The possible "Dropped Parts" SETS per raidable building type (salvage.md §2). A building doesn't
 *  roll items independently — each type has a FEW fixed sets, and an instance carries exactly ONE of
 *  them (two Raider Wells show different sets: one a 2-item set, the other a
 *  3-item set). The set is picked DETERMINISTICALLY at base-generation time ({@link rollDropSet}) and
 *  frozen into the defender snapshot — the battle sim never rolls. the raider WELL's known set is
 *  { mug, earthen-pottery }; its other observed set (3 unidentified items) is pending identification.
 *  Until raider-well art exists the central Raider HQ carries its sets. Other buildings TBD —
 *  absent rather than invented. */
export const RAID_DROP_SETS: Record<string, readonly ItemCost[]> = {
  // HQ set 1 = the raider-well pair. Set 2 stands in for the observed second
  // set (3 items, unidentified) — ✨ authored from installed parts until a reference names it.
  'building-raider-hq': [{ mug: 1, 'earthen-pottery': 1 }, { mug: 1, 'earthen-pottery': 1, 'energy-cell': 1 }],
  // ✨ owner-directed (2026-07-02): every raider building drops parts — thematic sets (salvage.md §2)
  'building-raider-gas-station': [{ 'old-tire': 1 }, { 'car-battery': 1 }, { 'old-tire': 1, 'sheet-metal': 1 }],
  'building-raider-defense-tower': [{ 'worn-car-spring': 1 }, { 'electric-motor': 1 }, { 'sheet-metal': 2 }],
};

/** Deterministically pick ONE drop set for a building instance — mulberry32 over `seed`, so the same
 *  base seed always yields the same set (base GENERATION only; never called inside the battle sim). */
export function rollDropSet(sets: readonly ItemCost[], seed: number): ItemCost {
  if (sets.length === 0) return {};
  let a = seed >>> 0;
  a = (a + 0x6d2b79f5) >>> 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return sets[Math.floor(r * sets.length)]!;
}

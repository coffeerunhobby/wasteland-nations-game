import { Container, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { gridToScreen } from '@wn/shared';

/**
 * Auto-tiling roads. A road is just a CELL (no stored orientation); the tile to draw is chosen from
 * which of its four grid neighbours are also roads. Neighbours map to the four diamond edges:
 *   NE = (gx, gy-1)   SE = (gx+1, gy)   SW = (gx, gy+1)   NW = (gx-1, gy)
 * encoded as a 4-bit mask NE=1, SE=2, SW=4, NW=8.
 */
const cellKey = (gx: number, gy: number): string => `${gx},${gy}`;

/**
 * Roads are flat OVERLAYS on the dirt (their transparent mortar gaps let the dirt show through),
 * drawn below buildings/units. Rebuilt whenever the road set changes — a single add/remove also
 * re-evaluates its neighbours, which the full rebuild handles for free.
 */
/** Per-set placement tuning. Defaults reproduce today's behaviour exactly (single-cell 128×64
 * tiles, centred). A larger alt art set (e.g. the photoreal cobble pieces) passes a uniform
 * `scale` and a tuned anchor so the diamond lands on the cell — dialled in on the live grid. */
export interface RoadTune {
  scale?: number;
  ax?: number;
  ay?: number;
}

/**
 * Directional road set keyed by the 4-bit neighbour mask (NE=1, SE=2, SW=4, NW=8). Holds **every
 * orientation explicitly** (11 connected pieces: 2 straights, 4 corners, 4 tees, 1 cross) so textured
 * art never mirrors. Indices 0/1/2/4/8 (isolated + end-caps) fall back to a straight stub, filled by
 * the caller.
 */
export type RoadMaskSet = Record<number, Texture>;

/** Masked roads: pick the tile whose own connections equal the cell's neighbour mask — a direct
 * `set[mask]` lookup, no flips. For a full 11-tile rotated set this is lossless on the diamond. */
export function buildRoadLayerMasked(roads: ReadonlySet<string>, set: RoadMaskSet, tune?: RoadTune): Container {
  const layer = new Container();
  const sc = tune?.scale ?? 1;
  const ax = tune?.ax ?? 0.5;
  const ay = tune?.ay ?? 0.5;
  for (const key of roads) {
    const [gx, gy] = key.split(',').map(Number) as [number, number];
    const mask =
      (roads.has(cellKey(gx, gy - 1)) ? 1 : 0) |
      (roads.has(cellKey(gx + 1, gy)) ? 2 : 0) |
      (roads.has(cellKey(gx, gy + 1)) ? 4 : 0) |
      (roads.has(cellKey(gx - 1, gy)) ? 8 : 0);
    const tex = set[mask] ?? set[5];
    if (!tex) continue;
    const spr = new Sprite(tex);
    spr.anchor.set(ax, ay);
    spr.scale.set(sc, sc);
    const p = gridToScreen(gx, gy);
    spr.position.set(p.x, p.y);
    layer.addChild(spr);
  }
  return layer;
}

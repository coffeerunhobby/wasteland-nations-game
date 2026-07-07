/**
 * Ground tiling for the 16 cut-combo tiles (cr31 / boristhebrave Wang articles).
 *
 * Tiles are cut by the diamond's vertex-cross, so each quadrant owns one EDGE (NE/SE/SW/NW).
 * Terrain identity therefore lives on EDGES: every shared edge gets one value (0=A light, 1=B
 * dark) from a single smooth terrain field sampled at the edge midpoint. Two cells that share an
 * edge read the same value => seamless. Smooth noise => large organic light/dark patches.
 *
 * Tile index (matches the baker): NE=1, SE=2, SW=4, NW=8 (bit set => terrain B).
 * Runtime cost = a few hashes + an index. No constraint solving.
 */

function hash01(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Single smooth terrain field in [0,1]; larger `scale` => larger patches. */
function field(x: number, y: number, scale = 6): number {
  const gx = x / scale, gy = y / scale;
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = smooth(gx - x0), fy = smooth(gy - y0);
  const top = hash01(x0, y0) * (1 - fx) + hash01(x0 + 1, y0) * fx;
  const bot = hash01(x0, y0 + 1) * (1 - fx) + hash01(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bot * fy;
}

// edge terrain value (0=A,1=B): sample the field at the edge midpoint
const edgeH = (a: number, b: number, bW: number): 0 | 1 => (field(a + 0.5, b) < bW ? 1 : 0);
const edgeV = (a: number, b: number, bW: number): 0 | 1 => (field(a, b + 0.5) < bW ? 1 : 0);

/**
 * Tile index (0..15) for cell (gx, gy) from its 4 shared edges. `bWeight` = fraction that is B.
 *   NE of (gx,gy) == SW of (gx,gy-1) == edgeH(gx, gy)
 *   SE of (gx,gy) == NW of (gx+1,gy) == edgeV(gx+1, gy)
 */
export function edgeTileIndex(gx: number, gy: number, bWeight = 0.45): number {
  const NE = edgeH(gx, gy, bWeight);
  const SE = edgeV(gx + 1, gy, bWeight);
  const SW = edgeH(gx, gy + 1, bWeight);
  const NW = edgeV(gx, gy, bWeight);
  return NE * 1 + SE * 2 + SW * 4 + NW * 8;
}

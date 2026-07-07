/**
 * Isometric projection & depth — the single source of grid<->screen math.
 * Implements docs/MECHANICS/isometric-rendering.md. Imported identically by client and server.
 */

export const TILE_W = 128;
export const TILE_H = 64;
export const HALF_W = TILE_W / 2; // 64
export const HALF_H = TILE_H / 2; // 32

export interface GridCoord {
  gx: number;
  gy: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Grid cell -> screen position of the tile center (before camera offset / zoom). */
export function gridToScreen(gx: number, gy: number): ScreenPoint {
  return { x: (gx - gy) * HALF_W, y: (gx + gy) * HALF_H };
}

/** Screen point -> fractional grid coords (inverse of gridToScreen). */
export function screenToGrid(x: number, y: number): GridCoord {
  return {
    gx: (x / HALF_W + y / HALF_H) / 2,
    gy: (y / HALF_H - x / HALF_W) / 2,
  };
}

/**
 * Painter's-algorithm depth. Larger = nearer the camera (drawn later / on top).
 * Multi-tile (N×N) objects pass their front-most cell (max gx+gy) — see the rendering spec.
 */
export function depthKey(gx: number, gy: number): number {
  return gx + gy;
}

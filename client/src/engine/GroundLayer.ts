import { Container, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { gridToScreen } from '@wn/shared';

/** How dark a fully-fogged tile is (0 = black). Beyond the lit lenses fades to this. */
const FOG_DARK = 0.1;

/** One lit lens of the fog of war: full bright within `r` cells of (cx,cy). FOG = WATER (owner,
 *  2026-07-03): the town casts one lens per working water source (radius = its water range + 2),
 *  plus a default "campfire" lens on the ruined oasis before any water flows — light follows water. */
export interface FogLens {
  cx: number;
  cy: number;
  r: number;
}

/**
 * Packed grey tint (`0xVVVVVV`) for the fog at cell (gx,gy): `0xffffff` (no change) inside ANY of the
 * `lenses`, fading to FOG_DARK over `fogBand` cells past the nearest rim (the UNION of the lenses is
 * lit — overlapping wells merge into one glow). Distance is measured in **grid space** (cells), not
 * screen pixels — so each lit region is a **2:1 ellipse** on the iso plane (round, but in the grid's
 * own 2:1 proportion, matching the isometric diamond), instead of a screen-true circle or a hard
 * Chebyshev diamond.
 * Shared by the ground, object, and unit layers so a sprite standing in the fog darkens to match the
 * tile under it. Lower packed value = darker (R=G=B), so callers can `Math.min` it across footprint
 * cells. (`fogInset` pulls every rim in by that many cells.)
 */
export function fogTint(gx: number, gy: number, fogBand: number, fogInset: number, lenses: readonly FogLens[]): number {
  let best = 0; // brightest lens wins
  for (const L of lenses) {
    // grid-space offset from the lens centre; |·| in cells → a 2:1 ellipse on screen (iso-proportioned)
    const over = Math.hypot(gx - L.cx, gy - L.cy) - (L.r - fogInset);
    if (over <= 0) return 0xffffff;
    const b = 1 - (over / fogBand) * (1 - FOG_DARK); // fade over fogBand cells
    if (b > best) best = b;
  }
  const bght = Math.max(FOG_DARK, best);
  const v = Math.round(bght * 255);
  return (v << 16) | (v << 8) | v;
}

/**
 * Ground = one self-seamless dirt base (repeat invisible at low contrast) + a **fog of war** that
 * darkens the edge of the world (see {@link fogTint}). The fog starts `fogInset` cells *inside* the
 * play grid — so the outermost `fogInset` rows are fogged yet still fully playable (fog is cosmetic;
 * gameplay runs off the grid) — and continues out through a `margin` of extra dirt so the screen
 * rectangle is always full of terrain (no blank in the iso diamond's corners). Drawn once (static).
 */
/** Global ground darken (owner, 2026-07-07: the base dirt was too warm/light). A near-neutral grey
 *  MULTIPLIED onto every tile's fog tint — darkens the whole ground, keeps the fog gradient, no
 *  art-file change. Faint COOL (blue) lean, NOT green — a green lean read "too olive" (owner). TUNE
 *  HERE: brighter → 0xffffff; cooler → raise B; warmer → raise R. */
const GROUND_TINT = 0xa6a6ac;
const mulTint = (a: number, b: number): number => {
  const r = (((a >> 16) & 0xff) * ((b >> 16) & 0xff) / 255) | 0;
  const g = (((a >> 8) & 0xff) * ((b >> 8) & 0xff) / 255) | 0;
  const bl = ((a & 0xff) * (b & 0xff) / 255) | 0;
  return (r << 16) | (g << 8) | bl;
};

export function buildGroundLayer(texture: Texture, cols: number, rows: number, margin: number, fogBand: number, fogInset: number, lenses: readonly FogLens[]): Container {
  const layer = new Container();
  for (let gy = -margin; gy < rows + margin; gy++) {
    for (let gx = -margin; gx < cols + margin; gx++) {
      const spr = new Sprite(texture);
      spr.anchor.set(0.5, 0.5);
      const p = gridToScreen(gx, gy);
      spr.position.set(p.x, p.y);
      spr.tint = mulTint(fogTint(gx, gy, fogBand, fogInset, lenses), GROUND_TINT);
      spr.cullable = true; // off-screen tiles skip rendering (CullerPlugin) — the grid is ~48×48 static sprites
      layer.addChild(spr);
    }
  }
  return layer;
}

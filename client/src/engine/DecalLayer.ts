import { Container, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { gridToScreen } from '@wn/shared';

/**
 * Decal layer (cosmetic): feather-edged 128×64 stamps (plants, rocks, stains) laid flat on the
 * ground, above dirt and below roads/objects. Purely visual — not part of the authoritative
 * Settlement. Positions come from a deterministic seed so the scatter is identical every load.
 */
export interface Decal {
  gx: number;
  gy: number;
  type: string;
}

export function buildDecalLayer(decals: Decal[], textures: Record<string, Texture>, fog?: (gx: number, gy: number) => number): Container {
  const layer = new Container();
  for (const d of decals) {
    const tex = textures[d.type];
    if (!tex) continue;
    const spr = new Sprite(tex);
    spr.anchor.set(0.5, 0.5); // authored 128×64 stamps sit centred on the tile (shadow baked at the base)
    if (fog) spr.tint = fog(d.gx, d.gy); // darken decals sitting in the fog so they match the ground
    const p = gridToScreen(d.gx, d.gy);
    spr.position.set(p.x, p.y);
    layer.addChild(spr);
  }
  return layer;
}

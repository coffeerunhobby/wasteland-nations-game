import { Container, Sprite, Texture } from 'pixi.js';
import { gridToScreen } from '@wn/shared';

/** Deterministic per-cell PRNG — a pile always gets the same stamp variation across rebuilds. */
function rngFor(gx: number, gy: number): () => number {
  let a = (Math.imul(gx, 374761393) + Math.imul(gy, 668265263)) >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * GRIME / DUST field (owner, 2026-07-06): one soft mottled dark stamp under each rubble pile, to
 * "visually glue" the scattered debris to the ground instead of each pile sitting on a clean tile.
 * Every stamp is the SAME grime colour with an opaque body + a feathered rim — so where piles
 * cluster, the bodies MERGE into one contiguous dirty zone (source-over fills toward the grime
 * colour, never past it → accumulation is capped by construction, no transparency stacking) and
 * only the outer edge feathers into clean ground. Scavenging a pile drops its stamp, so the ground
 * reads progressively cleaner. Sits above the base ground, below decals/roads/objects.
 */
export function buildGrimeLayer(cells: { gx: number; gy: number; n: number }[], tex: Texture, fog?: (gx: number, gy: number) => number, into?: Container): Container {
  const layer = into ?? new Container();
  for (const c of [...layer.children]) { layer.removeChild(c); c.destroy(); }
  for (const c of cells) {
    const r = rngFor(c.gx, c.gy);
    const cx = c.gx + (c.n - 1) / 2, cy = c.gy + (c.n - 1) / 2; // footprint centre cell
    const p = gridToScreen(cx, cy);
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.position.set(p.x, p.y);
    // FOG OF WAR over the grime: the fog darkens the ground per-tile, but grime sits ABOVE it — so
    // without this a bright stamp floats on a fogged edge tile. Tint by the fog at the stamp's cell.
    if (fog) s.tint = fog(Math.round(cx), Math.round(cy));
    s.rotation = (r() - 0.5) * 0.7;                    // slight per-pile turn — hides the repeat
    const base = 0.7 + c.n * 0.4;                      // cover the footprint (+spill for merging); bigger piles → bigger stain
    s.scale.set(base * (0.9 + r() * 0.3), base * (0.9 + r() * 0.3));
    if (r() < 0.5) s.scale.x = -s.scale.x;             // random flip for extra variation
    s.cullable = true;                                 // off-screen grime skips rendering (CullerPlugin)
    layer.addChild(s);
  }
  return layer;
}

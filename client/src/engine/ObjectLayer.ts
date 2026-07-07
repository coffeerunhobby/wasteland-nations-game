import { Container, Graphics, Rectangle, Sprite, Texture, extensions, CullerPlugin } from 'pixi.js';
import { gridToScreen, depthKey, HALF_W, HALF_H, isBuildingType } from '@wn/shared';

// VIEWPORT CULLING (2026-07-06): register the Culler plugin once — it runs before every app.render()
// and skips objects flagged `cullable` whose GLOBAL bounds (camera transform included) fall outside
// the screen. Registered here because both stages import this module, so it's in place before any
// app.init(). Cost = a cheap per-object bounds check; win = draw cost scales with what's VISIBLE, not
// the whole (growing) field. Objects opt in via `cullable = true` in `add()` below; units in Unit.ts.
extensions.add(CullerPlugin);

/**
 * Object layer: buildings & units on top of the ground. N×N footprints, the tall-object anchor
 * (object sits on its footprint, extends upward), and back-to-front depth sorting so front objects
 * occlude back ones. Each object is its own display object, added in depth order.
 *
 * Depth key: an object sorts by its FRONT-most footprint cell (max gx+gy), so it draws after —
 * and therefore occludes — everything behind its footprint, and is occluded by things in front.
 */

/**
 * Registry of real sprite assets. Each has an N×N footprint and a canvas; the engine derives the
 * anchor (= the footprint-diamond centre, pivot `(W/2, H − N*32)`) and the cell it pins to, so a
 * new building is just one row here + a loaded texture. Add well/mill/storehouse/tower likewise.
 */
export interface SpriteDef {
  n: number;
  canvasW: number;
  canvasH: number;
}
export const SPRITES: Record<string, SpriteDef> = {
  rubble: { n: 1, canvasW: 128, canvasH: 96 },
  dwelling: { n: 2, canvasW: 256, canvasH: 192 },
  farm: { n: 2, canvasW: 256, canvasH: 192 },
  townhall: { n: 4, canvasW: 512, canvasH: 512 },
  'townhall-t2': { n: 4, canvasW: 512, canvasH: 512 }, // Town Center — the tier-2 hall (spriteKey picks it at tier 2)
  'well-t0': { n: 4, canvasW: 512, canvasH: 512 }, // the OASIS ruin (pre-repair); upgrades to t1
  'well-t1': { n: 4, canvasW: 512, canvasH: 512 },
  'well-t2': { n: 4, canvasW: 512, canvasH: 512 },
  'auxwell-t1': { n: 2, canvasW: 256, canvasH: 224 }, // Auxiliary Well (category: Water Reserves) — secondary draw-well
  tower: { n: 2, canvasW: 256, canvasH: 320 }, // 2×2 footprint, tall (2-storey watchtower)
  'radio-t1': { n: 2, canvasW: 256, canvasH: 384 }, // Radio Transmitter — 2×2, tall scrap antenna mast
  mill: { n: 2, canvasW: 256, canvasH: 224 }, // Small Mill — biological producer (accrual buffer)
  mine: { n: 2, canvasW: 256, canvasH: 224 }, // Small Mine — mineral producer (ore sorter, same frame)
  forge: { n: 2, canvasW: 256, canvasH: 224 }, // Forge — mechanical producer (the canonical Mechanics workshop)
  'martial-t1': { n: 4, canvasW: 512, canvasH: 512 }, // Martial Hall (barracks) — tent drill-yard
  'martial-t2': { n: 4, canvasW: 512, canvasH: 512 }, // Martial Hall T2 — the quonset drill-hall
  storehouse: { n: 2, canvasW: 256, canvasH: 192 }, // Simple Storehouse — tarped crate stockpile
};
// rubble-field variants — all 1×1 iso tiles (128×96). 01 = original; 06 = cistern/"tank".
// Larger destroyed-building rubble (2×2 / 3×3 / 4×4) gets added here as that art lands. See rubble.ts.
for (const v of ['01', '02', '03', '04', '05', '06', '07', '08']) SPRITES[`rubble-${v}`] = { n: 1, canvasW: 128, canvasH: 96 };
// machinery wreckage — 1×1 scrap tiles, scavenged like rubble (future: yield Mechanical).
for (const v of ['01', '02', '03', '04']) SPRITES[`machinery-${v}`] = { n: 1, canvasW: 128, canvasH: 96 };
// the wrecked car — a 2×2 landmark, exactly one per map, placed west of the well (a quest piece).
SPRITES['rubble-car-01'] = { n: 2, canvasW: 256, canvasH: 192 };
// the ruined church — a 2×2 (tall) landmark, exactly one per map, placed north of the well (a quest piece).
SPRITES['rubble-church-01'] = { n: 2, canvasW: 256, canvasH: 320 };
// the crashed airliner — a 4×4 landmark, one per map (a quest piece). The biggest salvage haul.
SPRITES['rubble-plane-01'] = { n: 4, canvasW: 512, canvasH: 384 };
// raider (enemy) buildings — rendered in the battle/raid screen (BattleStage).
SPRITES['building-raider-gas-station'] = { n: 2, canvasW: 256, canvasH: 192 };
SPRITES['building-raider-hq'] = { n: 4, canvasW: 512, canvasH: 512 }; // the boss HQ (Axle)
SPRITES['building-raider-defense-tower'] = { n: 2, canvasW: 256, canvasH: 384 }; // shoots back (BattleStage)
// destroyed-building rubble swapped in on death (BattleStage): a 4×4 raider-base wreck + 2×2 variants.
SPRITES['building-raider-base-rubble'] = { n: 4, canvasW: 512, canvasH: 384 };
for (const v of ['a', 'b', 'c', 'd']) SPRITES[`building-rubble-2x2-${v}`] = { n: 2, canvasW: 256, canvasH: 192 };
// the big 4×4 collapsed frame — a gutted multi-storey shell, scattered rare in the town field (rubble.ts)
SPRITES['building-rubble-4x4'] = { n: 4, canvasW: 512, canvasH: 384 };
// THE SKYLINE's high-rise ruins — tall 2×2 dead towers (7-ish floors) ringing every map's outer band.
for (const v of ['a', 'b', 'c', 'd']) SPRITES[`building-highrise-ruin-2x2-${v}`] = { n: 2, canvasW: 256, canvasH: 448 };
// scaffold overlays shown over a tile with an active build/repair/scavenge job (keyed by footprint N).
SPRITES['scaffold-1'] = { n: 1, canvasW: 128, canvasH: 160 };
SPRITES['scaffold-2'] = { n: 2, canvasW: 256, canvasH: 256 };
SPRITES['scaffold-4'] = { n: 4, canvasW: 512, canvasH: 416 };
/** Scaffold sprite key for a footprint size (3×3 falls back to the 4×4 cage; none larger exists). */
export const scaffoldKey = (n: number): string => `scaffold-${n >= 4 ? 4 : n >= 2 ? 2 : 1}`;
/** Scaffold pivot Y (fraction of canvas) so the post-feet diamond — drawn higher than the standard
 * bottom band, with empty canvas below — lands on the tile's ground. Measured per art: cy = content
 * bottom − n*32, ÷ canvas height. */
const SCAFFOLD_ANCHOR_Y: Record<string, number> = { 'scaffold-1': 0.675, 'scaffold-2': 0.602, 'scaffold-4': 0.570 };
/** Render key for a (type, tier): tiered art is `type-tN`, otherwise just `type`. */
export const spriteKey = (type: string, tier = 1): string => (SPRITES[`${type}-t${tier}`] ? `${type}-t${tier}` : type);
export const spriteN = (type: string, tier = 1): number => SPRITES[spriteKey(type, tier)]?.n ?? 1;
/** Scavengeable debris scatter (incl. the skyline high-rises) — the set that gets a grime stain
 *  under it and a scavenge popup on click. Shared by the town and the defensive replay. */
export const isRubble = (type: string): boolean =>
  type.startsWith('rubble') || type.startsWith('machinery') || type.startsWith('building-rubble') || type.startsWith('building-highrise');

const DEBUG_FOOTPRINTS = false; // TEMP: outline each sprite's N×N footprint to check fit

/** A timed job on a building, tracked by wall-clock timestamps so progress is frame-rate
 * independent and authoritative (the server owns start/end; the client can't rush it).
 * `build` raises a ghosted site; `repair` promotes a tier-0 ruin to tier 1. */
export interface BuildingWork {
  kind: 'build' | 'repair' | 'scavenge' | 'recycle' | 'upgrade'; // upgrade = tier+1 as a real job
  need: number; // colonists reserved for the job
  dur: number; // total work duration ms — the timer only runs once a worker reaches the site
  start: number; // epoch ms when WORK began (set on worker arrival; 0 = travelling, not started yet)
  end: number; // start + dur (0 while travelling); the job is READY at end
}

export type WorldObject =
  | { kind: 'building'; gx: number; gy: number; n: number; h: number } // procedural placeholder
  | { kind: 'sprite'; type: string; gx: number; gy: number; tier?: number; health?: number; built?: boolean; work?: BuildingWork; prodAt?: number } // real art from SPRITES (built===false → under construction; prodAt = a producer's accrual clock)
  | { kind: 'unit'; gx: number; gy: number };

const sortKey = (o: WorldObject): number => {
  const n = o.kind === 'building' ? o.n : o.kind === 'sprite' ? spriteN(o.type, o.tier) : 1;
  return depthKey(o.gx + n - 1, o.gy + n - 1);
};

// iso box (cast-iron placeholder), drawn relative to its footprint-centre at local (0,0)
function drawBuilding(g: Graphics, n: number, h: number): void {
  const fw = n * HALF_W, fh = n * HALF_H;
  // ground footprint verts (E,S,W) and the same lifted up by h (top)
  const Ex = fw, Ey = 0, Sx = 0, Sy = fh, Wx = -fw, Wy = 0;
  const Ntx = 0, Nty = -fh - h, Etx = fw, Ety = -h, Stx = 0, Sty = fh - h, Wtx = -fw, Wty = -h;
  g.poly([Ex, Ey, Sx, Sy, Stx, Sty, Etx, Ety]).fill(0x29_27_1f); // right face (SE)
  g.poly([Sx, Sy, Wx, Wy, Wtx, Wty, Stx, Sty]).fill(0x39_36_2f); // left face (SW)
  g.poly([Ntx, Nty, Etx, Ety, Stx, Sty, Wtx, Wty]).fill(0x50_4c_40); // top
  g.poly([Ntx, Nty, Etx, Ety, Stx, Sty, Wtx, Wty]).stroke({ width: 1, color: 0x16_15_10, alpha: 0.5 });
}

// survivor pawn placeholder; feet at local (0,0)
function drawUnit(g: Graphics): void {
  g.ellipse(0, 1, 5, 2.5).fill({ color: 0x000000, alpha: 0.3 });   // contact shadow
  g.ellipse(0, -2, 4, 2.6).fill(0x2f_2b_22);                       // base
  g.rect(-2.5, -11, 5, 9).fill(0x3a_35_2c);                        // body
  g.circle(0, -12, 3).fill(0x6a_5e_46);                           // head
  g.rect(-2.5, -7, 5, 1.4).fill(0xc9_a2_3a);                      // mustard accent (sash)
}

/** STRIP DEPTH (isometric-rendering.md §Depth). A multi-cell building is one sprite, but it stands
 * over a RANGE of footprint depths — so a single zIndex makes units snap fully in front of or behind
 * it, never *through* it. Slice the canvas into HALF_W-wide vertical screen columns (runtime texture
 * sub-frames — no re-art) and give each strip:
 *  - its OWN `zIndex` = the front cell of the footprint DIAGONAL it covers (`frontZ − min(n−1, off)`),
 *    so units sharing this container interleave column-by-column and genuinely walk BEHIND the piece;
 *  - the fog tint of that diagonal (screen-x maps to `gx − gy`; strip at centre-offset `off` covers
 *    cells with `dx − dy = round(off)`), so a piece straddling the gradient shades across itself.
 * This supersedes the old single-sprite tint + the resolveUnitDepth bump. */
function addStrips(add: (c: Container, zi: number) => void, tex: Texture, n: number, W: number, H: number, px: number, py: number, fog: ((gx: number, gy: number) => number) | undefined, gx: number, gy: number, alpha: number, frontZ: number, depthStrips: boolean, pivotY = H - n * 32): void {
  const left = px - W / 2;
  const top = py - pivotY; // default = the single-sprite pivot (W/2, H − n*32); scaffolds pass theirs
  for (let x0 = 0; x0 < W; x0 += HALF_W) {
    const w = Math.min(HALF_W, W - x0);
    const off = (x0 + w / 2 - W / 2) / HALF_W; // signed column offset from the footprint centre, in cells
    let tint = 0xffffff;
    if (fog) {
      const d = Math.max(-(n - 1), Math.min(n - 1, Math.round(off)));
      let sum = 0, cnt = 0;
      for (let dx = 0; dx < n; dx++) { const dy = dx - d; if (dy >= 0 && dy < n) { sum += fog(gx + dx, gy + dy) & 0xff; cnt++; } }
      const v = Math.round(sum / cnt); tint = (v << 16) | (v << 8) | v;
    }
    const strip = new Sprite(new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x + x0, tex.frame.y, w, tex.frame.height) }));
    strip.tint = tint;
    strip.alpha = alpha;
    strip.position.set(left + x0, top);
    // buildings: per-strip DEPTH (front cell of the diagonal) so units weave. rubble/skyline: uniform
    // front key — the strips are only for fog tinting, no depth interleave (keeps the sprite count sane).
    add(strip, depthStrips ? frontZ - Math.min(n - 1, Math.abs(off)) : frontZ);
  }
}

/** Tag on every display object this builder adds — a shared scene container can sweep and rebuild
 *  ONLY these, leaving unit sprites (which live in the same container for occlusion) untouched. */
export const OBJ_LABEL = 'wn-obj';

/**
 * Build (or append to) the depth-sorted object scene. Every sprite gets `zIndex = depthKey(front
 * cell)` and the container sorts by zIndex — so anything else sharing the container with a
 * compatible zIndex (units at `fx+fy`, corpses) interleaves correctly with the buildings ("render
 * colonists in the same layer as the buildings"; isometric-rendering.md §Depth). Pass `into` to
 * append into an existing scene container instead of a fresh nested one — a NESTED container is one
 * opaque sibling and can never interleave with the parent's other children.
 */
export function buildObjectLayer(objects: WorldObject[], textures: Record<string, Texture>, fog?: (gx: number, gy: number) => number, into?: Container): Container {
  const layer = into ?? new Container();
  layer.sortableChildren = true;
  const sorted = [...objects].sort((a, b) => sortKey(a) - sortKey(b));
  for (const o of sorted) {
    // every display object an object contributes (sprite, strips, scaffold, debug) shares the
    // object's depth key + the sweep tag
    const z = sortKey(o);
    // add-with-explicit-depth (strips pass their own per-column zIndex); `put` = the object's single key.
    // `cullable`: opt every ground object into viewport culling (off-screen ones skip rendering).
    const add = (c: Container, zi: number): void => { c.zIndex = zi; c.cullable = true; c.label = OBJ_LABEL; layer.addChild(c); };
    const put = (c: Container): void => add(c, z);
    if (o.kind === 'sprite') {
      const key = spriteKey(o.type, o.tier);
      const def = SPRITES[key];
      const tex = textures[key];
      if (!def || !tex) continue;
      const c = (def.n - 1) / 2;
      const p = gridToScreen(o.gx + c, o.gy + c);
      // fog over the footprint: darkest cell for the single-sprite tint (a piece in the fog matches
      // the ground), min/max spread to detect a piece STRADDLING the gradient (→ strip-tinted)
      let tint = 0xffffff, minV = 255, maxV = 0;
      if (fog) {
        for (let dy = 0; dy < def.n; dy++) for (let dx = 0; dx < def.n; dx++) {
          const v = fog(o.gx + dx, o.gy + dy) & 0xff; if (v < minV) minV = v; if (v > maxV) maxV = v;
        }
        tint = (minV << 16) | (minV << 8) | minV;
      }
      // STRIP the sprite when it's a multi-cell BUILDING (units weave behind it — per-strip depth) OR
      // a non-building piece STRADDLING the fog gradient (fog tint only, uniform depth). Everything
      // else is a single sprite. `depthStrips` = building → per-column depth; rubble/skyline → uniform.
      const bldg = isBuildingType(o.type);
      const strip = def.n >= 2 && (bldg || (!!fog && maxV - minV > 8));
      // A building being RAISED shows only its scaffold (the structure appears on COLLECT). Repair /
      // scavenge keep their structure/rubble and get the scaffold layered on top while worked.
      const raising = o.work?.kind === 'build';
      if (!raising) {
        const alpha = o.built === false ? 0.45 : 1; // (only matters before the scaffold flow; harmless)
        if (strip) {
          addStrips(add, tex, def.n, def.canvasW, def.canvasH, p.x, p.y, fog, o.gx, o.gy, alpha, z, bldg);
        } else {
          const spr = new Sprite(tex);
          spr.alpha = alpha;
          spr.tint = tint;
          spr.anchor.set(0.5, (def.canvasH - def.n * 32) / def.canvasH);
          spr.position.set(p.x, p.y);
          put(spr);
        }
      }
      if (o.work) {
        // scaffold overlay while the job runs (build / repair / scavenge / recycle / upgrade)
        const sk = scaffoldKey(def.n);
        const sdef = SPRITES[sk];
        const stex = textures[sk];
        if (sdef && stex) {
          const anchorY = SCAFFOLD_ANCHOR_Y[sk] ?? (sdef.canvasH - sdef.n * 32) / sdef.canvasH;
          if (strip) {
            // strip the scaffold like the structure under it: buildings get depth (workers weave its
            // rails), a scavenged rubble pile gets uniform fog-strips
            addStrips(add, stex, sdef.n, sdef.canvasW, sdef.canvasH, p.x, p.y, fog, o.gx, o.gy, 1, z, bldg, anchorY * sdef.canvasH);
          } else {
            const ss = new Sprite(stex);
            ss.tint = tint;
            ss.anchor.set(0.5, anchorY);
            ss.position.set(p.x, p.y);
            put(ss);
          }
        }
      }
      if (DEBUG_FOOTPRINTS) {
        const n = def.n;
        const N = gridToScreen(o.gx, o.gy);
        const E = gridToScreen(o.gx + n - 1, o.gy);
        const S = gridToScreen(o.gx + n - 1, o.gy + n - 1);
        const Wc = gridToScreen(o.gx, o.gy + n - 1);
        const dbg = new Graphics();
        dbg
          .poly([N.x, N.y - HALF_H, E.x + HALF_W, E.y, S.x, S.y + HALF_H, Wc.x - HALF_W, Wc.y])
          .stroke({ width: 2, color: 0x00ffff, alpha: 0.95 });
        put(dbg);
      }
      continue;
    }
    const g = new Graphics();
    if (o.kind === 'building') {
      const cx = o.gx + (o.n - 1) / 2, cy = o.gy + (o.n - 1) / 2; // footprint-centre cell
      const p = gridToScreen(cx, cy);
      g.position.set(p.x, p.y);
      drawBuilding(g, o.n, o.h);
    } else {
      const p = gridToScreen(o.gx, o.gy);
      g.position.set(p.x, p.y);
      drawUnit(g);
    }
    put(g);
  }
  return layer;
}

/** The real game start: a single ruined OASIS well (tier 0) at the centre, ringed by road. */
export const WELL_START = { gx: 10, gy: 10 } as const; // 4×4 footprint → cells 10..13
export const DEMO_OBJECTS: WorldObject[] = [
  { kind: 'sprite', type: 'well', gx: WELL_START.gx, gy: WELL_START.gy, tier: 0 }, // OASIS, ruined — repair to T1
];

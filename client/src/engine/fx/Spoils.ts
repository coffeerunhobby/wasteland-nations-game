import { Container, Sprite, Text } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { FxSystem } from './Particles';

/**
 * Field spoils — the shared "loot lands ON the isometric plane" presentation (salvage.md §2),
 * used by BOTH the battle scene (wrecked buildings) and the home town (scavenged rubble).
 *
 * A spoil icon TOSSES out of its source in a small lob (one tumble, dust puff on landing), LIES
 * on the ground for {@link LIFE_S} seconds, then fades out on its own. Brushing the pointer over
 * a landed spoil pops it early (hover-to-sweep). ALL of it is cosmetic: the game's actual loot
 * accounting (battle results, scavenge grants) never reads this layer.
 *
 * Also owns the resource "+N" gain POPS (icon bursts up, arcs to a side, number as subtitle) both
 * scenes share — see {@link SpoilsFx.popGain}.
 */

const LIFE_S = 5;   // a landed spoil lies this long, then fades (owner, 2026-07-02)
const POP_S = 0.2;  // hover-sweep pop-out
const FADE_S = 0.5; // end-of-life fade-out

interface Spoil {
  spr: Container; // icon + its offset drop-shadow copy (owner, 2026-07-04: readability on rubble)
  x0: number; y0: number; x1: number; y1: number;
  t: number;    // 0..1 flight progress
  dur: number;  // flight seconds
  age: number;  // seconds since landing
  pop: number;  // >0 = hover-swept, popping out
  fade: number; // >0 = lifetime over, fading out
}

/** An icon with a Terraria-style OUTLINE: the silhouette stamped in near-black all around (8
 *  directions), then the icon on top — a crisp rim that separates from ANY background, where a
 *  single offset shadow just smudged into the rubble (owner, 2026-07-04). */
function shadowedIcon(tex: Texture): Container {
  const c = new Container();
  const O = 2.5;
  for (const [dx, dy] of [[-O, 0], [O, 0], [0, -O], [0, O], [-O, -O], [O, -O], [-O, O], [O, O]]) {
    const sh = new Sprite(tex);
    sh.anchor.set(0.5);
    sh.tint = 0x0a0a08;
    sh.alpha = 0.9;
    sh.position.set(dx!, dy!);
    c.addChild(sh);
  }
  const ic = new Sprite(tex);
  ic.anchor.set(0.5);
  c.addChild(ic);
  return c;
}

export class SpoilsFx {
  /** The stage's depth-sorted scene (objectLayer). When set, spoil icons are added HERE with
   *  zIndex = their landing cell's diagonal (+0.1 so they win ties against the rubble they land on)
   *  — so loot lies over the debris under it but a building/walker in FRONT still covers it. A
   *  separate flat layer can't do that: below the scene it vanishes under the rubble field, above
   *  it it floats over walkers (both were shipped bugs, 2026-07-03). */
  scene: Container | null = null;
  /** Fallback flat container when no scene is attached (kept for the FX Lab). */
  readonly lootLayer = new Container();
  /** Resource "+N" gain pops — added near the top of the scene. */
  readonly floaterLayer = new Container();
  private loot: Spoil[] = [];
  // a resource "pop" now LIVES like a part: fly (up + arc to a side) → land → lie (hover-sweepable)
  // → fade. The number rides centred ON the icon (owner, 2026-07-07).
  private gains: { c: Container; vx: number; vy: number; landY: number; landed: boolean; age: number; pop: number; fade: number }[] = [];

  constructor(private readonly fx: FxSystem) {}

  /** Toss one spoil icon from (x0,y0) to (x1,y1) — world px. `k` staggers the flight a touch. */
  toss(tex: Texture, scale: number, x0: number, y0: number, x1: number, y1: number, k = 0): void {
    const spr = shadowedIcon(tex);
    spr.scale.set(scale);
    spr.position.set(x0, y0);
    spr.zIndex = y1 / 32 + 0.1; // depth of its LANDING cell (screen y = (gx+gy)·HALF_H), winning ties vs the ground pile
    (this.scene ?? this.lootLayer).addChild(spr);
    this.loot.push({ spr, x0, y0, x1, y1, t: 0, dur: 0.55 + (k % 3) * 0.12, age: 0, pop: 0, fade: 0 });
  }

  /** A resource GAIN pop (owner, 2026-07-07): the resource ICON bursts straight UP out of the
   *  ground point (x,`groundY`), then falls to a random side under gravity and LANDS — where it
   *  lies (hover-sweepable) and fades on its own, exactly like a tossed part. Its tone-coloured
   *  amount rides CENTRED ON the icon (inside the texture — no "+" sign). `k` alternates the
   *  sideways kick so several types splay apart instead of stacking. */
  popGain(tex: Texture, color: number, amount: number, x: number, groundY: number, k = 0): void {
    if (amount <= 0) return;
    const c = new Container();
    const icon = shadowedIcon(tex);
    icon.scale.set(0.9);
    c.addChild(icon);
    const tx = new Text({ text: `${amount}`, style: {
      fontFamily: 'Arial, sans-serif', fontSize: 22, fontWeight: '400', fill: color,
      stroke: { color: 0x14130f, width: 4 },
      dropShadow: { color: 0x000000, alpha: 0.85, blur: 2, distance: 0, angle: 0 },
    } });
    tx.anchor.set(0.5, 0.5); // centred ON the icon — the number reads as the resource's own label
    tx.position.set(0, 0);
    c.addChild(tx);
    c.position.set(x, groundY);
    this.floaterLayer.addChild(c);
    const side = k % 2 === 0 ? 1 : -1;                 // alternate sides so a stack of types splays
    const vx = side * (35 + Math.random() * 70);       // gentle sideways drift → falls to a side
    const vy = -300 - Math.random() * 50;              // strong upward kick → it goes up first
    this.gains.push({ c, vx, vy, landY: groundY, landed: false, age: 0, pop: 0, fade: 0 });
  }

  /** Hover-to-sweep: any LANDED spoil near world point (wx,wy) starts its pop-out. */
  sweepAt(wx: number, wy: number): void {
    for (const l of this.loot) {
      if (l.pop > 0 || l.fade > 0 || l.t < 1) continue; // mid-flight or already going
      if (Math.abs(wx - l.spr.x) < 18 && Math.abs(wy - l.spr.y) < 18) {
        l.pop = 0.0001;
        this.fx.dustPuff(l.spr.x, l.spr.y, 0.4); // the little sweep puff
      }
    }
    for (const g of this.gains) { // resource pops sweep the same way once landed
      if (g.pop > 0 || g.fade > 0 || !g.landed) continue;
      if (Math.abs(wx - g.c.x) < 18 && Math.abs(wy - g.c.y) < 18) {
        g.pop = 0.0001;
        this.fx.dustPuff(g.c.x, g.c.y, 0.4);
      }
    }
  }

  /** Advance all spoils + floaters by `dtMs` (call from the scene's render ticker). */
  update(dtMs: number): void {
    const dt = Math.min(dtMs, 100) / 1000;
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i]!;
      if (l.pop > 0) { // hover-swept: shrink + drift up, quickly gone
        l.pop = Math.min(1, l.pop + dt / POP_S);
        l.spr.scale.set(l.spr.scale.x * Math.max(0.0001, 1 - dt * 9));
        l.spr.y -= 40 * dt;
        l.spr.alpha = 1 - l.pop;
        if (l.pop >= 1) this.remove(i);
        continue;
      }
      if (l.fade > 0) { // lifetime over: gentle fade in place
        l.fade = Math.min(1, l.fade + dt / FADE_S);
        l.spr.alpha = 1 - l.fade;
        if (l.fade >= 1) this.remove(i);
        continue;
      }
      if (l.t < 1) { // in flight: ease-out lob with one tumble
        l.t = Math.min(1, l.t + dt / l.dur);
        const e = 1 - (1 - l.t) * (1 - l.t);
        l.spr.x = l.x0 + (l.x1 - l.x0) * e;
        l.spr.y = l.y0 + (l.y1 - l.y0) * e - 46 * Math.sin(Math.PI * l.t);
        l.spr.rotation = l.t * Math.PI * 2 * (l.dur > 0.6 ? 1 : -1);
        if (l.t >= 1) {
          l.spr.rotation = 0;
          this.fx.dustPuff(l.spr.x, l.spr.y, 0.5);
        }
        continue;
      }
      l.age += dt; // lying on the field
      if (l.age >= LIFE_S) l.fade = 0.0001;
    }
    const G = 620; // gravity px/s² — pulls the pop back down after its upward kick
    for (let i = this.gains.length - 1; i >= 0; i--) {
      const g = this.gains[i]!;
      if (g.pop > 0) { // hover-swept: shrink + drift up, quickly gone (parity with loot)
        g.pop = Math.min(1, g.pop + dt / POP_S);
        g.c.scale.set(Math.max(0.0001, g.c.scale.x * (1 - dt * 9)));
        g.c.y -= 40 * dt;
        g.c.alpha = 1 - g.pop;
        if (g.pop >= 1) this.removeGain(i);
        continue;
      }
      if (g.fade > 0) { // lifetime over: gentle fade in place
        g.fade = Math.min(1, g.fade + dt / FADE_S);
        g.c.alpha = 1 - g.fade;
        if (g.fade >= 1) this.removeGain(i);
        continue;
      }
      if (!g.landed) { // in flight: up, then fall to a side under gravity
        g.vy += G * dt;
        g.c.x += g.vx * dt;
        g.c.y += g.vy * dt;
        if (g.vy > 0 && g.c.y >= g.landY) { g.c.y = g.landY; g.landed = true; g.age = 0; this.fx.dustPuff(g.c.x, g.c.y, 0.4); }
        continue;
      }
      g.age += dt; // lying on the field, like a part
      if (g.age >= LIFE_S) g.fade = 0.0001;
    }
  }

  private removeGain(i: number): void {
    const g = this.gains[i]!;
    this.floaterLayer.removeChild(g.c);
    g.c.destroy({ children: true });
    this.gains.splice(i, 1);
  }

  /** Remove everything immediately (scene rebuild / screen close). */
  clear(): void {
    for (const l of this.loot) l.spr.destroy({ children: true });
    this.loot = [];
    for (const g of this.gains) g.c.destroy({ children: true });
    this.gains = [];
    this.lootLayer.removeChildren();
    this.floaterLayer.removeChildren();
  }

  /** Alive spoils (dev/tests). */
  count(): number {
    return this.loot.length;
  }

  private remove(i: number): void {
    const l = this.loot[i]!;
    l.spr.parent?.removeChild(l.spr); // scene or fallback layer — whichever holds it
    l.spr.destroy({ children: true });
    this.loot.splice(i, 1);
  }
}

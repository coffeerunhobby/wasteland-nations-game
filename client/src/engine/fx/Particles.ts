import { Container, Graphics, Sprite } from 'pixi.js';
import type { Renderer, Texture, BLEND_MODES } from 'pixi.js';

/**
 * Particle FX — the Terraria dust model (docs/DESIGN/particle-fx.md).
 *
 * RENDER-ONLY, by hard rule: the deterministic battle sim never spawns, sees, or is affected by a
 * particle, so `Math.random()` is fine here (same boundary as the death animation). Effects are
 * emitted by the RENDERER from facts it already observes (projectile flight, impacts, destruction).
 *
 * Design copied from Terraria's Dust/Gore systems:
 *  - trails are a side effect of motion (emit per frame while something flies)
 *  - impacts are velocity-jittered bursts, not authored animations
 *  - particles FADE × SHRINK together; additive blend for energy, normal for matter
 *  - hard global budget — when full, new spawns are silently skipped (degrade, never lag)
 */

/** Global alive-particle budget. Spawns beyond it are dropped (trails degrade first by nature —
 *  they spawn most often); impacts stay readable because the cap is far above their burst size. */
const MAX_PARTICLES = 1000;

interface Particle {
  spr: Sprite;
  vx: number; // px/s
  vy: number;
  gravity: number;   // px/s² downward
  drag: number;      // fraction of velocity RETAINED per second (1 = none, 0.1 = heavy)
  life: number;      // seconds remaining
  maxLife: number;
  scaleRate: number; // scale multiplier per second (>1 grows — smoke; <1 shrinks — flame)
  spin: number;      // rad/s
  fadePow: number;   // alpha = (life/maxLife)^fadePow — higher = dies bright then snuffs
  flicker: number;   // 0..1 random per-frame alpha jitter (fire)
  baseAlpha: number;
}

interface SpawnOpts {
  tex: Texture;
  x: number; y: number;
  vx?: number; vy?: number;
  gravity?: number;
  drag?: number;
  life?: number;
  scale?: number;
  scaleRate?: number;
  spin?: number;
  fadePow?: number;
  flicker?: number;
  alpha?: number;
  tint?: number;
  blend?: BLEND_MODES;
}

const rnd = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
const pick = <T,>(a: readonly T[]): T => a[(Math.random() * a.length) | 0]!;

// wasteland palette (particle-fx.md §3)
const DUST_TAN = [0xb0a488, 0x9c9077, 0x8a7f6a] as const;
const ROCK = [0x6b6154, 0x5b544a, 0x4a443b] as const;
const FLAME = [0xffe9a0, 0xffd27a, 0xffab52, 0xff8c3a] as const;
const SMOKE = [0x54504a, 0x45423c, 0x38352f, 0x2e2c28] as const;
const SPARK = 0xffe9a0;

export class FxSystem {
  /** Add this to the scene above whatever the effects should cover (projectiles). */
  readonly layer = new Container();
  private readonly alive: Particle[] = [];
  private readonly free: Sprite[] = [];
  private tex: { dust: Texture; soft: Texture; spark: Texture; chip: Texture } | null = null;

  /** Generate the four particle textures (no art dependency — tiny Graphics rasters). */
  init(renderer: Renderer): void {
    if (this.tex) return;
    const gen = (g: Graphics): Texture => {
      const t = renderer.generateTexture(g);
      g.destroy();
      return t;
    };
    // dust: a 6px quad (rotates like Terraria's) with a lit core
    const dust = new Graphics().rect(0, 0, 6, 6).fill({ color: 0xffffff }).rect(1, 1, 3, 3).fill({ color: 0xffffff, alpha: 0.6 });
    // soft: a radial blob approximated by stacked circles (glow / smoke body)
    const soft = new Graphics();
    for (const [r, a] of [[14, 0.10], [11, 0.16], [8, 0.26], [5, 0.45], [2.5, 0.85]] as const) soft.circle(16, 16, r).fill({ color: 0xffffff, alpha: a });
    // spark: a thin sliver, stretched along its velocity by rotation
    const spark = new Graphics().roundRect(0, 0, 10, 2.5, 1.2).fill({ color: 0xffffff });
    // chip: an irregular rock shard
    const chip = new Graphics().poly([0, 3, 3, 0, 7, 1, 8, 5, 4, 7]).fill({ color: 0xffffff });
    this.tex = { dust: gen(dust), soft: gen(soft), spark: gen(spark), chip: gen(chip) };
  }

  /** Alive particle count (the Lab's readout / budget checks). */
  count(): number {
    return this.alive.length;
  }

  /** Remove every particle immediately (field rebuild / screen close). */
  clear(): void {
    for (const p of this.alive) this.recycle(p.spr);
    this.alive.length = 0;
  }

  /** Advance all particles by `dtMs`. Call from the render ticker EVERY frame — the cosmetic clock
   *  keeps running while the sim is paused/finished, so smoke drifts over the wreckage. */
  update(dtMs: number): void {
    const dt = Math.min(dtMs, 100) / 1000; // clamp a tab-switch spike; never fast-forward a blast
    for (let i = this.alive.length - 1; i >= 0; i--) {
      const p = this.alive[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.recycle(p.spr);
        this.alive[i] = this.alive[this.alive.length - 1]!;
        this.alive.pop();
        continue;
      }
      p.vy += p.gravity * dt;
      const k = Math.pow(p.drag, dt);
      p.vx *= k;
      p.vy *= k;
      p.spr.x += p.vx * dt;
      p.spr.y += p.vy * dt;
      p.spr.rotation += p.spin * dt;
      const s = Math.pow(p.scaleRate, dt);
      p.spr.scale.x *= s;
      p.spr.scale.y *= s;
      const frac = p.life / p.maxLife;
      p.spr.alpha = p.baseAlpha * Math.pow(frac, p.fadePow) * (p.flicker > 0 ? 1 - p.flicker * Math.random() : 1);
    }
  }

  private recycle(spr: Sprite): void {
    spr.visible = false;
    this.free.push(spr);
  }

  private spawn(o: SpawnOpts): void {
    if (!this.tex || this.alive.length >= MAX_PARTICLES) return; // over budget → silently skip
    let spr = this.free.pop();
    if (!spr) {
      spr = new Sprite();
      spr.anchor.set(0.5);
      spr.cullable = true; // pooled FX quad — off-screen impacts/trails skip rendering (CullerPlugin)
      this.layer.addChild(spr);
    }
    spr.texture = o.tex;
    spr.visible = true;
    spr.position.set(o.x, o.y);
    spr.rotation = rnd(0, Math.PI * 2);
    const sc = o.scale ?? 1;
    spr.scale.set(sc);
    spr.tint = o.tint ?? 0xffffff;
    spr.blendMode = o.blend ?? 'normal';
    const life = o.life ?? 0.6;
    const baseAlpha = o.alpha ?? 1;
    spr.alpha = baseAlpha;
    this.alive.push({
      spr,
      vx: o.vx ?? 0, vy: o.vy ?? 0,
      gravity: o.gravity ?? 0,
      drag: o.drag ?? 1,
      life, maxLife: life,
      scaleRate: o.scaleRate ?? 1,
      spin: o.spin ?? 0,
      fadePow: o.fadePow ?? 1,
      flicker: o.flicker ?? 0,
      baseAlpha,
    });
  }

  // ── presets (particle-fx.md §6) — emitters, not particle types ──────────────────────────────

  /** Faint dust smoked off a lobbed stone — SOFT expanding puffs (never solid quads: anything opaque
   *  reads as a bead-chain of pebbles behind the stone). Emit by DISTANCE, not by tick: BattleStage
   *  lays one puff per TRAIL_SPACING px of travel along each frame's motion segment, so the ribbon
   *  is even at any speed or frame rate (tick-stamped emission beaded on every tower's first shot). */
  stoneTrail(x: number, y: number): void {
    const t = this.tex!;
    this.spawn({
      tex: t.soft, x: x + rnd(-2, 2), y: y + rnd(-2, 2),
      vx: rnd(-8, 8), vy: rnd(-14, -4), drag: 0.4,
      life: rnd(0.3, 0.5), scale: rnd(0.38, 0.55), scaleRate: 2.0,
      tint: pick(DUST_TAN), alpha: 0.26, fadePow: 1.3, // denser 7px spacing → each puff a touch bigger + fainter
    });
  }

  /** A stone LEAVES the thrower (tower/catapult muzzle): a chunky dust kick + a chip or two —
   *  the launch reads as a mechanical heave, not a stone appearing from nowhere. */
  stoneLaunch(x: number, y: number): void {
    const t = this.tex!;
    for (let i = 0; i < 4; i++) {
      const a = rnd(-Math.PI, 0); // kick upward/outward
      const sp = rnd(30, 90);
      this.spawn({
        tex: t.soft, x: x + rnd(-4, 4), y: y + rnd(-2, 4),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        drag: 0.3, life: rnd(0.3, 0.55), scale: rnd(0.4, 0.65), scaleRate: 1.8,
        tint: pick(DUST_TAN), alpha: 0.55, fadePow: 1.2,
      });
    }
    for (let i = 0; i < 2; i++) {
      const a = rnd(-Math.PI * 0.8, -Math.PI * 0.2);
      const sp = rnd(50, 130);
      this.spawn({
        tex: t.chip, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 420, drag: 0.8, life: rnd(0.35, 0.6), scale: rnd(0.5, 0.8),
        spin: rnd(-10, 10), tint: pick(ROCK), fadePow: 0.5,
      });
    }
  }

  /** Stone lands: rock chips fly (gravity) inside a dust ring. */
  stoneImpact(x: number, y: number): void {
    const t = this.tex!;
    for (let i = 0; i < 6; i++) { // chips — matter, normal blend, tumble under gravity
      const a = rnd(-Math.PI, 0) * 0.9 - 0.05; // mostly upward fan
      const sp = rnd(60, 190);
      this.spawn({
        tex: t.chip, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 420, drag: 0.75, life: rnd(0.5, 0.9),
        scale: rnd(0.6, 1.1), scaleRate: 0.82, spin: rnd(-12, 12),
        tint: pick(ROCK), fadePow: 0.5,
      });
    }
    for (let i = 0; i < 5; i++) { // dust ring — hangs, expands, fades
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(15, 55);
      this.spawn({
        tex: t.soft, x, y: y + 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.5 - 12,
        drag: 0.25, life: rnd(0.5, 0.9), scale: rnd(0.5, 0.8), scaleRate: 1.7,
        tint: pick(DUST_TAN), alpha: 0.5, fadePow: 1.2,
      });
    }
  }

  /** Muzzle flash: a hot additive bloom + a short spark fan along the firing angle. */
  bulletMuzzle(x: number, y: number, angle: number): void {
    const t = this.tex!;
    this.spawn({ tex: t.soft, x, y, life: 0.12, scale: 1.1, scaleRate: 0.3, tint: 0xffe9a0, blend: 'add', fadePow: 0.7 });
    for (let i = 0; i < 4; i++) {
      const a = angle + rnd(-0.3, 0.3);
      const sp = rnd(180, 380);
      this.spawn({
        tex: t.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        drag: 0.05, life: rnd(0.1, 0.2), scale: rnd(0.7, 1.1),
        tint: SPARK, blend: 'add', fadePow: 0.8, spin: 0,
      });
    }
  }

  /** Tracer sparks along a bullet's flight line — call once per tick while it flies. */
  bulletTrail(x: number, y: number, angle: number): void {
    const t = this.tex!;
    for (let i = 0; i < 2; i++) {
      this.spawn({
        tex: t.spark, x: x + rnd(-2, 2), y: y + rnd(-2, 2),
        vx: Math.cos(angle) * -30 + rnd(-8, 8), vy: Math.sin(angle) * -30 + rnd(-8, 8),
        drag: 0.2, life: rnd(0.1, 0.18), scale: rnd(0.5, 0.8),
        tint: SPARK, blend: 'add', alpha: 0.9, fadePow: 1,
      });
    }
  }

  /** Bullet strikes: a spark fan off the surface + a small dust breath. */
  bulletImpact(x: number, y: number, angle = -Math.PI / 2): void {
    const t = this.tex!;
    const back = angle + Math.PI; // sparks ricochet back the way the bullet came
    for (let i = 0; i < 6; i++) {
      const a = back + rnd(-0.9, 0.9);
      const sp = rnd(120, 320);
      this.spawn({
        tex: t.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 300, drag: 0.35, life: rnd(0.2, 0.45), scale: rnd(0.5, 0.9),
        tint: SPARK, blend: 'add', fadePow: 1.1,
      });
    }
    for (let i = 0; i < 2; i++) {
      this.spawn({
        tex: t.soft, x, y, vx: rnd(-20, 20), vy: rnd(-30, -8), drag: 0.3,
        life: rnd(0.3, 0.5), scale: rnd(0.4, 0.6), scaleRate: 1.6,
        tint: pick(DUST_TAN), alpha: 0.45, fadePow: 1.2,
      });
    }
  }

  /** Rocket exhaust: hot flame (additive, shrinks fast) inside a rising smoke ribbon — per tick. */
  rocketTrail(x: number, y: number, angle: number): void {
    const t = this.tex!;
    const bx = Math.cos(angle + Math.PI), by = Math.sin(angle + Math.PI); // exhaust points backward
    for (let i = 0; i < 2; i++) { // flame core
      this.spawn({
        tex: t.soft, x: x + bx * rnd(2, 8), y: y + by * rnd(2, 8),
        vx: bx * rnd(40, 90) + rnd(-10, 10), vy: by * rnd(40, 90) + rnd(-10, 10),
        drag: 0.15, life: rnd(0.15, 0.3), scale: rnd(0.45, 0.7), scaleRate: 0.25,
        tint: pick(FLAME), blend: 'add', flicker: 0.35, fadePow: 0.8,
      });
    }
    this.spawn({ // smoke — outlives the flame, expands and drifts up
      tex: t.soft, x: x + bx * rnd(6, 14), y: y + by * rnd(6, 14),
      vx: bx * rnd(10, 30) + rnd(-12, 12), vy: by * rnd(10, 30) - rnd(8, 26),
      drag: 0.4, life: rnd(1.1, 1.8), scale: rnd(0.35, 0.55), scaleRate: 2.1,
      tint: pick(SMOKE), alpha: 0.5, fadePow: 1.3, spin: rnd(-1, 1),
    });
  }

  /** The big one: flash → fireball → smoke column → debris, all scaled by `size` (≈ footprint). */
  explosion(x: number, y: number, size = 1): void {
    const t = this.tex!;
    const s = Math.max(0.5, size);
    // flash — one huge additive bloom, gone in a blink
    this.spawn({ tex: t.soft, x, y, life: 0.15, scale: 3.2 * s, scaleRate: 1.6, tint: 0xfff3c8, blend: 'add', fadePow: 0.6 });
    for (let i = 0; i < Math.round(10 * s); i++) { // fireball — additive flame bursting outward
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(30, 150) * s;
      this.spawn({
        tex: t.soft, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.8 - 20,
        drag: 0.2, life: rnd(0.3, 0.6), scale: rnd(0.7, 1.3) * s, scaleRate: 0.45,
        tint: pick(FLAME), blend: 'add', flicker: 0.3, fadePow: 0.9,
      });
    }
    for (let i = 0; i < Math.round(9 * s); i++) { // smoke — slow, grows, rises, lingers
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(15, 70) * s;
      this.spawn({
        tex: t.soft, x, y: y - 4, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6 - rnd(15, 45),
        drag: 0.35, life: rnd(1.2, 2.2), scale: rnd(0.6, 1.1) * s, scaleRate: 1.8,
        tint: pick(SMOKE), alpha: 0.6, fadePow: 1.4, spin: rnd(-1.5, 1.5),
      });
    }
    for (let i = 0; i < Math.round(8 * s); i++) { // debris — chips under gravity
      const a = rnd(-Math.PI, 0);
      const sp = rnd(90, 260) * Math.sqrt(s);
      this.spawn({
        tex: t.chip, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 460, drag: 0.8, life: rnd(0.6, 1.1), scale: rnd(0.6, 1.2),
        spin: rnd(-14, 14), tint: pick(ROCK), fadePow: 0.4,
      });
    }
    for (let i = 0; i < Math.round(6 * s); i++) { // hot sparks riding the blast front
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(150, 380) * Math.sqrt(s);
      this.spawn({
        tex: t.spark, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 240, drag: 0.4, life: rnd(0.25, 0.55), scale: rnd(0.6, 1),
        tint: SPARK, blend: 'add', fadePow: 1,
      });
    }
  }

  /** A small ground-dust breath (fighter collapse, arrow/spear strikes). */
  dustPuff(x: number, y: number, size = 1): void {
    const t = this.tex!;
    for (let i = 0; i < Math.round(5 * size); i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(10, 45) * size;
      this.spawn({
        tex: t.soft, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.45 - 10,
        drag: 0.3, life: rnd(0.4, 0.7), scale: rnd(0.4, 0.7) * size, scaleRate: 1.6,
        tint: pick(DUST_TAN), alpha: 0.5, fadePow: 1.2,
      });
    }
  }

  /** A MELEE strike lands on a structure: a quick additive impact ping + masonry chips spraying
   *  back toward the attacker + a dust breath. Small on purpose — swarms land many per second. */
  meleeHit(x: number, y: number): void {
    const t = this.tex!;
    this.spawn({ tex: t.soft, x, y, life: 0.09, scale: 0.55, scaleRate: 0.4, tint: 0xfff3c8, blend: 'add', fadePow: 0.7 }); // the ping
    for (let i = 0; i < 3; i++) {
      const a = rnd(-Math.PI, 0) * 0.8 - 0.1;
      const sp = rnd(50, 150);
      this.spawn({
        tex: t.chip, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        gravity: 430, drag: 0.75, life: rnd(0.3, 0.55), scale: rnd(0.4, 0.7),
        spin: rnd(-12, 12), tint: pick(ROCK), fadePow: 0.5,
      });
    }
    this.spawn({
      tex: t.soft, x, y: y + 2, vx: rnd(-15, 15), vy: rnd(-22, -6),
      drag: 0.3, life: rnd(0.25, 0.45), scale: rnd(0.35, 0.5), scaleRate: 1.6,
      tint: pick(DUST_TAN), alpha: 0.45, fadePow: 1.2,
    });
  }

  /** Flamethrower jet — call once per tick while the trigger is held: a wavering cone of additive
   *  flame that slows under heavy drag (reach ≈ 350 px), swells as it cools, and sheds smoke motes
   *  that outlive the fire. The dragon-breath look is pure emission — no projectile entity at all. */
  flameJet(x: number, y: number, angle: number): void {
    const t = this.tex!;
    this.spawn({ tex: t.soft, x, y, life: 0.1, scale: 0.9, tint: 0xffe9a0, blend: 'add', fadePow: 0.8 }); // muzzle glow anchors the jet
    for (let i = 0; i < 6; i++) {
      const a = angle + rnd(-0.13, 0.13);
      const sp = rnd(520, 820);
      this.spawn({
        tex: t.soft, x: x + rnd(-2, 2), y: y + rnd(-2, 2),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rnd(0, 25),
        drag: 0.35, life: rnd(0.4, 0.7), scale: rnd(0.4, 0.65), scaleRate: 2.4,
        tint: pick(FLAME), blend: 'add', flicker: 0.4, fadePow: 1.1,
      });
    }
    this.spawn({ // one smoke mote per tick, born out along the jet where the fire dies
      tex: t.soft, x: x + Math.cos(angle) * rnd(120, 300), y: y + Math.sin(angle) * rnd(120, 300),
      vx: Math.cos(angle) * rnd(40, 90), vy: -rnd(15, 45),
      drag: 0.3, life: rnd(0.8, 1.5), scale: rnd(0.4, 0.7), scaleRate: 1.9,
      tint: pick(SMOKE), alpha: 0.4, fadePow: 1.3, spin: rnd(-1, 1),
    });
  }

  /** The faintest air streak (arrow/spear flight) — barely-there, just enough to read speed. */
  streakTrail(x: number, y: number): void {
    const t = this.tex!;
    this.spawn({
      tex: t.dust, x: x + rnd(-1.5, 1.5), y: y + rnd(-1.5, 1.5),
      vx: rnd(-6, 6), vy: rnd(-6, 6), drag: 0.4,
      life: rnd(0.12, 0.2), scale: rnd(0.35, 0.55), scaleRate: 0.6,
      tint: 0xcfc8b6, alpha: 0.35, fadePow: 1,
    });
  }
}

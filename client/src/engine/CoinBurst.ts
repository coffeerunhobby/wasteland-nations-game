import { Container, Sprite, Text } from 'pixi.js';
import type { Texture } from 'pixi.js';

/** Which resource icon a coin shows. */
export type CoinKind = 'biological' | 'mineral' | 'mechanical' | 'gold';

/** Per-resource accent (kept in sync with the --tone-* CSS vars used by the HUD rail). */
const TONE: Record<CoinKind, string> = {
  biological: '#bfe6a8',
  mineral: '#8ec5ec',
  mechanical: '#e6a55c',
  gold: '#f0d68a',
};
const ORDER: CoinKind[] = ['biological', 'mineral', 'mechanical', 'gold'];

interface Coin {
  sprite: Sprite;
  vx: number; // px/s
  vy: number; // px/s (negative = up)
  floorY: number; // settle line (just below the spawn so loot lands near its source)
  spin: number; // rad/s
  base: number; // base sprite scale (for the collect pop)
  rested: boolean; // has it settled on the ground?
  timer: number; // seconds since spawn
  collectAt: number; // seconds after spawn to auto-collect (staggered → one-by-one)
  collecting: number; // -1 = not yet; else elapsed collect-anim time
}

interface Label {
  text: Text;
  life: number;
}

// Lightweight gravity+bounce, tuned for a quick "loot pops out" burst (NOT real collision physics).
const GRAVITY = 900; // px/s²
const BOUNCE = 0.45; // fraction of vertical speed kept per floor hit
const COIN_SIZE = 22; // on-screen px (icons are 64px art, scaled down)
const DROP = 26; // how far below the spawn point a coin settles
const REST_HOLD = 1.1; // seconds a coin lies on the ground before it starts disappearing
const STAGGER = 0.13; // gap between successive coins vanishing (one after another)
const COLLECT_DUR = 0.16; // collect "pop" (grow + fade) duration
const HOVER_R2 = 28 * 28; // pointer-within radius² that collects a resting coin early
const MAX_PER_BURST = 12; // cap coins per resource so a big haul doesn't bury the screen
const LABEL_LIFE = 1.1; // seconds the +N number lives
const LABEL_RISE = 26; // px/s the number drifts up
const LABEL_ROW = 24; // vertical gap when several resources are gained at once

/**
 * Screen-space "coins out of the reward" effect. Each gain pops resource-icon coins out of the
 * source with a short gravity+bounce arc; they then **lie on the ground and disappear one after
 * another** (no mass fade), and **hovering the cursor over a resting coin collects it early**. A
 * colored **+N** number rises beside the burst. Lives on an overlay container above the world and
 * is ticked each frame (faithful to a classic drop-and-dismiss feel).
 */
export class CoinBurst {
  private readonly coins: Coin[] = [];
  private readonly labels: Label[] = [];
  private px = -1e6; // last pointer position (screen px); far away until the mouse moves
  private py = -1e6;

  constructor(private readonly layer: Container, private readonly tex: Record<string, Texture>) {}

  /** Feed the current pointer position (screen px) so hovering can collect resting coins early. */
  setPointer(x: number, y: number): void {
    this.px = x;
    this.py = y;
  }

  /** Pop coins + a +N number out of screen point (x,y) for each resource gained (amount > 0). */
  burst(x: number, y: number, gains: Partial<Record<CoinKind, number>>): void {
    let row = 0;
    for (const kind of ORDER) {
      const amt = Math.round(gains[kind] ?? 0);
      if (amt <= 0) continue;
      const tex = this.tex[kind];
      if (tex) {
        const n = Math.max(1, Math.min(MAX_PER_BURST, amt));
        for (let i = 0; i < n; i++) {
          const s = new Sprite(tex);
          s.anchor.set(0.5);
          s.width = s.height = COIN_SIZE;
          s.position.set(x, y);
          this.layer.addChild(s);
          this.coins.push({
            sprite: s,
            vx: (Math.random() - 0.5) * 320,
            vy: -200 - Math.random() * 220,
            floorY: y + DROP,
            spin: (Math.random() - 0.5) * 6,
            base: s.scale.x,
            rested: false,
            timer: 0,
            collectAt: REST_HOLD + i * STAGGER,
            collecting: -1,
          });
        }
      }
      // the "+N" number, beside the burst (and stacked when several resources land together)
      const t = new Text({
        text: `+${amt}`,
        style: {
          fontFamily: 'system-ui, "Segoe UI", sans-serif',
          fontSize: 22,
          fontWeight: '400',
          fill: TONE[kind],
          stroke: { color: '#0c0e0a', width: 4 },
          dropShadow: { color: '#000000', alpha: 0.6, blur: 2, distance: 1, angle: Math.PI / 2 },
        },
      });
      t.anchor.set(0, 0.5);
      t.position.set(x + 18, y - 6 - row * LABEL_ROW);
      this.layer.addChild(t);
      this.labels.push({ text: t, life: LABEL_LIFE });
      row++;
    }
  }

  /** Advance coins (physics → rest → staggered/hover collect) and the +N numbers by `dt` seconds. */
  update(dt: number): void {
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i]!;
      c.timer += dt;
      if (c.collecting < 0) {
        c.vy += GRAVITY * dt;
        c.sprite.x += c.vx * dt;
        c.sprite.y += c.vy * dt;
        c.sprite.rotation += c.spin * dt;
        if (c.sprite.y > c.floorY) {
          c.sprite.y = c.floorY;
          c.vy *= -BOUNCE;
          c.vx *= 0.85; // friction on landing
          c.spin *= 0.7;
          if (Math.abs(c.vy) < 40) {
            c.vy = 0;
            c.rested = true;
          }
        }
        const dx = c.sprite.x - this.px;
        const dy = c.sprite.y - this.py;
        const hovered = c.rested && dx * dx + dy * dy < HOVER_R2;
        if (c.timer >= c.collectAt || hovered) c.collecting = 0; // begin the collect pop
      } else {
        c.collecting += dt;
        const ct = Math.min(1, c.collecting / COLLECT_DUR);
        c.sprite.scale.set(c.base * (1 + 0.6 * ct)); // grow as it's "collected"
        c.sprite.alpha = 1 - ct;
        if (ct >= 1) {
          this.layer.removeChild(c.sprite);
          c.sprite.destroy();
          this.coins.splice(i, 1);
        }
      }
    }
    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i]!;
      l.text.y -= LABEL_RISE * dt;
      l.life -= dt;
      l.text.alpha = Math.min(1, l.life / 0.4); // hold, then fade over the last 0.4s
      if (l.life <= 0) {
        this.layer.removeChild(l.text);
        l.text.destroy();
        this.labels.splice(i, 1);
      }
    }
  }

  /** Remove every coin + number immediately (e.g. on reset/wipe). */
  clear(): void {
    for (const c of this.coins) {
      this.layer.removeChild(c.sprite);
      c.sprite.destroy();
    }
    this.coins.length = 0;
    for (const l of this.labels) {
      this.layer.removeChild(l.text);
      l.text.destroy();
    }
    this.labels.length = 0;
  }
}

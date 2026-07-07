import { AnimatedSprite } from 'pixi.js';
import { gridToScreen, HALF_W, HALF_H } from '@wn/shared';
import { DIRECTIONS, STANCES } from './CharacterSheet';
import type { CharacterSheet, StanceName } from './CharacterSheet';

export interface Cell {
  gx: number;
  gy: number;
}

/**
 * Screen-space movement octant → sheet row. We project the grid-space velocity into screen space
 * (the iso lattice) and bucket its angle into 8 sectors, then add FACING_OFFSET so the drawn row
 * faces the way the unit is actually moving. Tuned against the rendered atlas (the Mixamo scout's
 * `--yaw0`); bump by ±2 for a 90° error, by 4 for a 180° one.
 */
const FACING_OFFSET = 6;
function facingRow(dgx: number, dgy: number): number {
  const sdx = (dgx - dgy) * HALF_W;
  const sdy = (dgx + dgy) * HALF_H;
  const o = Math.round(Math.atan2(sdy, sdx) / (Math.PI / 4)) + FACING_OFFSET;
  return ((o % DIRECTIONS) + DIRECTIONS) % DIRECTIONS;
}

/**
 * A unit that glides smoothly along a path of grid cells. Position is a float (sub-tile), so
 * movement is continuous — the sprite only SNAPS its facing to the nearest of 8 drawn
 * directions, which reads as smooth. Idle when the path is exhausted; loops if asked.
 */
export class Unit {
  readonly sprite: AnimatedSprite;
  private gx: number;
  private gy: number;
  private dir = 2; // start facing S (toward camera)
  private stance: StanceName = 'idle';
  private activity: StanceName = 'idle'; // what to play when stopped (idle, or 'work' at a job site)
  private path: Cell[] = [];
  private loopPath: Cell[] | null = null;
  readonly speed: number; // tiles per second

  constructor(private readonly sheet: CharacterSheet, start: Cell, speed = 2.5) {
    this.gx = start.gx;
    this.gy = start.gy;
    this.speed = speed;
    this.sprite = new AnimatedSprite(sheet.frames.idle[this.dir]!);
    this.sprite.anchor.set(0.5, 0.72); // feet near bottom-center of the 128px cell
    this.sprite.cullable = true; // viewport culling: off-screen units skip rendering (CullerPlugin)
    this.sprite.animationSpeed = STANCES.idle.speed;
    this.sprite.play();
    this.sync();
  }

  /** Queue a path; if `loop`, refill and repeat forever (for the demo patrol). */
  walk(path: Cell[], loop = false): void {
    this.path = [...path];
    this.loopPath = loop ? [...path] : null;
  }

  /** True when the unit has nothing queued (free to receive a new destination). */
  isIdle(): boolean {
    return this.path.length === 0 && !this.loopPath;
  }

  /** The stance played while stopped (default `idle`). Set `work` so a colonist kneel-works on
   * arrival at a job site; reset to `idle` when the job ends. While moving, `run` still wins. */
  setActivity(stance: StanceName): void {
    this.activity = stance;
  }

  /** Current cell (rounded), for spawn/proximity checks. */
  get cell(): Cell {
    return { gx: Math.round(this.gx), gy: Math.round(this.gy) };
  }

  /** Precise sub-tile position, for range/distance checks in the combat sim. */
  get pos(): Cell {
    return { gx: this.gx, gy: this.gy };
  }

  /** Render-only: place the sprite at (gx,gy), face the (vx,vy) velocity, play `stance`. Used when an
   *  external sim owns movement (BattleStage renders from the shared battle sim). Near-zero velocity
   *  keeps the last facing. IsoStage's walk()/update() path is unaffected. */
  renderAt(gx: number, gy: number, vx: number, vy: number, stance: StanceName): void {
    this.gx = gx;
    this.gy = gy;
    const dir = (Math.abs(vx) > 1e-4 || Math.abs(vy) > 1e-4) ? facingRow(vx, vy) : this.dir;
    this.setAnim(stance, dir);
    this.sync();
  }

  private setAnim(stance: StanceName, dir: number): void {
    if (stance === this.stance && dir === this.dir) return;
    this.stance = stance;
    this.dir = dir;
    this.sprite.textures = this.sheet.frames[stance][dir]!;
    this.sprite.animationSpeed = STANCES[stance].speed;
    this.sprite.play();
  }

  /** Play the one-shot DEATH collapse for the current facing and HOLD the last frame as a corpse.
   *  Render-only — the sim has already removed the fighter; the AnimatedSprite advances on Pixi's
   *  shared ticker (like idle/run), so no further renderAt calls are needed. `loop = false` makes it
   *  stop on the final (fallen) frame. Purely cosmetic → deterministic replay is unaffected. */
  playDeath(): void {
    this.stance = 'death';
    this.sprite.textures = this.sheet.frames.death[this.dir]!;
    this.sprite.animationSpeed = STANCES.death.speed;
    this.sprite.loop = false;
    this.sprite.gotoAndPlay(0);
  }

  update(dt: number): void {
    if (this.path.length === 0) {
      if (this.loopPath) this.path = [...this.loopPath];
      else {
        this.setAnim(this.activity, this.dir);
        return;
      }
    }
    const t = this.path[0]!;
    const dgx = t.gx - this.gx;
    const dgy = t.gy - this.gy;
    const dist = Math.hypot(dgx, dgy);
    if (dist < 1e-4) {
      this.path.shift();
      return;
    }
    this.setAnim('run', facingRow(dgx, dgy));
    const step = this.speed * dt;
    if (dist <= step) {
      this.gx = t.gx;
      this.gy = t.gy;
      this.path.shift();
    } else {
      this.gx += (dgx / dist) * step;
      this.gy += (dgy / dist) * step;
    }
    this.sync();
  }

  private sync(): void {
    const p = gridToScreen(this.gx, this.gy);
    this.sprite.position.set(p.x, p.y);
    this.sprite.zIndex = this.gx + this.gy; // depth sort within the entity layer
  }
}

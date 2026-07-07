import type { Container } from 'pixi.js';
import { Unit } from './Unit';
import type { Cell } from './Unit';
import type { CharacterSheet } from './CharacterSheet';

/** A walkable-cell test: in bounds and not inside a building/rubble footprint (roads/dirt are fine). */
export type Walkable = (gx: number, gy: number) => boolean;
/** Road-preferring pathfinder: waypoint cells after `from` up to `to`, or null if unreachable. */
export type FindPath = (from: Cell, to: Cell) => Cell[] | null;

/** At most this many colonists wander outside the oasis at once; the rest stay home (unrendered). */
const IDLE_MAX = 5;

interface Wanderer {
  unit: Unit;
  pause: number; // seconds to idle before strolling to the next spot
}
interface JobWorker {
  homeward: boolean; // true once released → walking back to the oasis to despawn (the Unit is the map key)
}

/** Opaque handle to a survivor sent on a job; pass it back to `release`. */
export type Worker = { readonly unit: Unit };

/**
 * The on-screen colonists. Only {@link IDLE_MAX} wander outside at a time (ambient life around the
 * oasis); the rest of the population is "home" and unrendered. When a job needs N workers they
 * **exit the oasis** (spawn at `home`), path **along roads** to the site, work, then walk home and
 * despawn. All movement uses the pathfinder, so colonists stick to roads and never cut through
 * buildings/rubble. Ticked each frame.
 */
export class Survivors {
  private readonly idle: Wanderer[] = [];
  private readonly jobWorkers = new Map<Unit, JobWorker>();
  private population = 0;
  private home: Cell;

  constructor(
    private readonly layer: Container,
    private readonly sheet: CharacterSheet,
    private readonly walkable: Walkable,
    private readonly findPath: FindPath,
    private readonly isRoad: (gx: number, gy: number) => boolean,
    home: Cell,
    private readonly fog?: (gx: number, gy: number) => number,
  ) {
    this.home = home;
  }

  /** Move the oasis doorstep (spawn/return + wander anchor) — e.g. when the town hall is (re)placed. */
  setCenter(c: Cell): void {
    this.home = c;
  }

  /** Set the colony's colonist count; the visible idle pool is min(5, population − workers). */
  setPopulation(population: number): void {
    this.population = Math.max(0, population);
  }

  update(dt: number): void {
    // keep the idle pool at min(IDLE_MAX, free population) — free = not currently on a job
    const target = Math.max(0, Math.min(IDLE_MAX, this.population - this.jobWorkers.size));
    while (this.idle.length < target) this.spawnIdle();
    while (this.idle.length > target) this.despawnIdle();

    for (const w of this.idle) {
      w.unit.update(dt);
      this.tint(w.unit);
      if (!w.unit.isIdle()) continue;
      w.pause -= dt;
      if (w.pause <= 0) {
        const dest = this.wanderTarget();
        if (dest) w.unit.walk(this.findPath(w.unit.cell, dest) ?? [dest]);
        w.pause = 1.5 + Math.random() * 3;
      }
    }

    for (const [unit, jw] of this.jobWorkers) {
      unit.update(dt);
      this.tint(unit);
      if (jw.homeward && unit.isIdle()) { // arrived home → leave the world
        this.layer.removeChild(unit.sprite);
        unit.sprite.destroy();
        this.jobWorkers.delete(unit);
      }
    }
  }

  /** Send a colonist out of the oasis to a work cell; null if none are free. Pass the handle to `release`. */
  dispatch(cell: Cell): Worker | null {
    if (this.jobWorkers.size >= this.population) return null; // every colonist already working
    const unit = new Unit(this.sheet, this.home, 0.65 + Math.random() * 0.4); // matches the WALK gait (the old 1.3–2.1 was tuned for the run cycle → skating)
    this.layer.addChild(unit.sprite);
    unit.setActivity('work'); // runs to the site, then kneel-works once the path is exhausted
    unit.walk(this.findPath(this.home, cell) ?? [cell]);
    this.jobWorkers.set(unit, { homeward: false });
    return { unit };
  }

  /** Job done → the worker walks back to the oasis and despawns on arrival. */
  release(worker: Worker): void {
    const jw = this.jobWorkers.get(worker.unit);
    if (!jw) return;
    jw.homeward = true;
    worker.unit.setActivity('idle'); // done working — walk home and idle/despawn
    worker.unit.walk(this.findPath(worker.unit.cell, this.home) ?? [this.home]);
  }

  /** Run `cb` over every on-screen colonist — idle wanderers AND dispatched job workers. Used by the
   *  depth-resolve pass to lift colonists over the building they stand in front of. */
  eachUnit(cb: (u: Unit) => void): void {
    for (const w of this.idle) cb(w.unit);
    for (const u of this.jobWorkers.keys()) cb(u);
  }

  clear(): void {
    for (const w of this.idle) { this.layer.removeChild(w.unit.sprite); w.unit.sprite.destroy(); }
    this.idle.length = 0;
    for (const unit of this.jobWorkers.keys()) { this.layer.removeChild(unit.sprite); unit.sprite.destroy(); }
    this.jobWorkers.clear();
  }

  private tint(unit: Unit): void {
    if (this.fog) { const c = unit.cell; unit.sprite.tint = this.fog(c.gx, c.gy); }
  }

  private spawnIdle(): void {
    const unit = new Unit(this.sheet, this.home, 0.65 + Math.random() * 0.4); // walk-gait speed (see dispatch)
    this.layer.addChild(unit.sprite);
    this.idle.push({ unit, pause: Math.random() * 2 });
  }

  private despawnIdle(): void {
    const w = this.idle.pop();
    if (!w) return;
    this.layer.removeChild(w.unit.sprite);
    w.unit.sprite.destroy();
  }

  /** A wander destination near the oasis — prefer a nearby road cell so colonists hang on the roads. */
  private wanderTarget(): Cell | null {
    const R = 7;
    const roads: Cell[] = [];
    for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) {
      const gx = this.home.gx + dx, gy = this.home.gy + dy;
      if (this.isRoad(gx, gy) && this.walkable(gx, gy)) roads.push({ gx, gy });
    }
    if (roads.length) return roads[Math.floor(Math.random() * roads.length)]!;
    for (let i = 0; i < 24; i++) { // fallback: any walkable cell nearby
      const gx = Math.round(this.home.gx + (Math.random() * 2 - 1) * 6);
      const gy = Math.round(this.home.gy + (Math.random() * 2 - 1) * 6);
      if (this.walkable(gx, gy)) return { gx, gy };
    }
    return null;
  }
}

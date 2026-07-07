/**
 * Battle sim — the PURE, deterministic combat simulation (no rendering), shared by the client
 * (preview/replay via BattleStage) and the server (authoritative results + AI-generated raids).
 * Implements docs/MECHANICS/combat.md: 20 Hz fixed timestep, 5:00 = 6000 ticks; attackers path to a
 * building and hit it (melee contact, or a thrown projectile for ranged); towers lob stones back
 * (damage lands on projectile impact); reputation = the weighted fraction of buildings destroyed.
 *
 * This is the SINGLE source of truth for combat: `BattleStage.ts` renders from this state. It mirrors
 * the deployed BattleStage exactly (projectile-deferred damage, focus-fire, defend mode, the reconciled
 * tower weapon) so replays + AI training match the live game byte-for-byte.
 *
 * Determinism (combat.md §11): no Math.random, no Date.now, stable id-ordered iteration, only
 * +−×÷/sqrt/hypot. Projectile flight time comes from the (deterministic) iso screen distance, so it
 * matches the renderer. Same (base, unit budget, command log) → identical result + hash on any machine.
 */
import { BUILDINGS, buildingMaxHealth, isBuildingType } from './catalog';
import type { ItemCost } from './catalog';
import { RAID_DROP_SETS, rollDropSet } from './items';
import { unitStats, speedTilesPerSec, damagePerHit, rangeTiles } from './units';
import type { UnitStats } from './units';
import { gridToScreen } from '../iso';

export const TICK_HZ = 20;
export const TICK_SECONDS = 1 / TICK_HZ;
export const TOTAL_TICKS = 5 * 60 * TICK_HZ; // 6000 (5:00 hard stop)
export const DECISION_INTERVAL = 10; // ticks between commander decisions (~0.5s)
/** Reputation bounds: FIXED symmetric ±37, both modes, every matchup (✨ owner, 2026-07-04 —
 *  "lets do -37 +37 always. no more weird numbers"). Supersedes the canonical per-matchup
 *  bounds (a reference showed −40…+34) and closes the open bound-formula question (combat.md §13). */
export const DEFAULT_REP_MIN = -37, DEFAULT_REP_MAX = 37;

/** What a ranged attack throws. `speed` = world px/sec; `arc` is render-only (see BattleStage). */
export type ProjectileKind = 'stone' | 'arrow' | 'spear';
export const PROJECTILE: Record<ProjectileKind, { speed: number; arc: number }> = {
  stone: { speed: 440, arc: 0.22 },
  arrow: { speed: 900, arc: 0.05 },
  spear: { speed: 640, arc: 0.10 },
};
/** Ranged unit categories → their projectile. Melee (skirmisher/brawler) throw nothing (contact hit). */
const PROJECTILE_FOR_CATEGORY: Partial<Record<string, ProjectileKind>> = { archer: 'arrow' };

/** A building weapon (towers shoot back). Same hit formula as units; `range` is in tiles. */
export interface Weapon {
  readonly damage: number;
  readonly range: number;
  readonly fireRate: number;
  readonly armorPen: number;
  readonly projectile: ProjectileKind;
}
/** Reconciled with deployed BattleStage: range 6 (384px), slow stone lob (~1 shot / 2.5s). */
export const TOWER_WEAPON: Weapon = { damage: 8, range: 6, fireRate: 0.4, armorPen: 0, projectile: 'stone' };
/** Which building types shoot back, and with what. Shared so the renderer can't drift from the sim. */
export const WEAPON_FOR: Record<string, Weapon> = {
  'building-raider-defense-tower': TOWER_WEAPON,
  tower: TOWER_WEAPON, // player stone tower defends the home base (mode:'defend')
};

/** The tutorial "Raiders are testing us" attackers — a deliberately WEAK probe (HP 8 → a tower one-shots
 *  them). Authored here, tutorial-local; never a catalog unit. */
export const TUTORIAL_RAIDER: UnitStats = { damage: 6, health: 8, speed: 1000, range: 1, fireRate: 2, armor: 0, armorPen: 0, populationNeeded: 1 };
export const TUTORIAL_RAIDER_SPEED_TPS = 0.5;

/** Footprint + HP + display name for raider buildings (not in the catalog; player buildings resolve
 *  from the catalog). Placeholders until the catalog covers raider art (combat.md §13). */
export const RAIDER: Record<string, { n: number; hp: number; name: string }> = {
  'building-raider-hq': { n: 4, hp: 1400, name: "Raiders' HQ" },
  'building-raider-apartment': { n: 4, hp: 800, name: 'Raider Apartment' },
  'building-raider-gas-station': { n: 2, hp: 450, name: 'Gas Station' },
  'building-raider-defense-tower': { n: 2, hp: 500, name: 'Defense Tower' },
};

/** A tick-stamped command (combat.md §6/§7). The INPUT log — you replay FROM this ({@link runReplay}).
 *  A SPAWN row carries unitIds/gx/gy; an ORDER row carries `order` (direct a squad at a building). */
export interface BattleCommand {
  readonly tick: number;
  readonly side: 'atk' | 'def';
  readonly unitIds?: readonly number[];
  readonly gx?: number;
  readonly gy?: number;
  readonly order?: { readonly squad: number; readonly building: number };
}

/**
 * A battle EVENT — one entry in the deterministic OUTPUT transcript: the "chess move list" of what the
 * sim DID (spawns, fires, hits, deaths, destructions). Where {@link BattleCommand} is the input you
 * replay FROM, this is the readable/testable record of consequences. `src`/`dst` are canonical ids —
 * a fighter's `id`, or a building's INDEX into `buildings`. Because {@link stepBattle} iterates in
 * stable id order, the transcript is itself deterministic: same (base, command log) → identical events,
 * so it diffs move-by-move and hashes tighter than end-state. Recording is OPT-IN (`initBattle` `record`)
 * so the AI's millions of headless episodes stay allocation-free.
 */
export type BattleEvent =
  | { readonly t: number; readonly k: 'spawn'; readonly id: number; readonly gx: number; readonly gy: number }
  | { readonly t: number; readonly k: 'fire'; readonly src: number; readonly srcKind: 'unit' | 'tower'; readonly dst: number; readonly proj: ProjectileKind | null }
  | { readonly t: number; readonly k: 'hit'; readonly dst: number; readonly dstKind: 'unit' | 'building'; readonly dmg: number; readonly hpLeft: number; readonly src?: number /* melee attacker's fighter id (contact hits only — projectile hits land from the projectile) */ }
  | { readonly t: number; readonly k: 'order'; readonly squad: number; readonly dst: number }
  | { readonly t: number; readonly k: 'death'; readonly id: number }
  | { readonly t: number; readonly k: 'destroy'; readonly building: number }
  | { readonly t: number; readonly k: 'end'; readonly rep: number; readonly win: boolean; readonly ticks: number };

/** One placed building in the base being raided (catalog type OR raider art key); tier defaults to 1. */
export interface BattleBuilding {
  readonly type: string;
  readonly gx: number;
  readonly gy: number;
  readonly tier?: number;
  readonly central?: boolean; // the base's heart (Raider HQ / Oasis Well) — destroyed = base taken
  /** This INSTANCE's "Dropped Parts" — rolled at base-generation time (rollDrops, items.ts) and frozen
   *  into the snapshot; shown on hover (combat.md §7) and awarded on destruction. The sim never rolls. */
  readonly drops?: ItemCost;
}

/** The base being raided — a raider camp, a player colony, or (mode:'defend') your own town under attack.
 *  Render-only fields (props/decals/roads/tex) live on the client's extended type, not here. */
export interface BattleBase {
  readonly cols: number;
  readonly rows: number;
  readonly buildings: readonly BattleBuilding[];
  readonly mode?: 'raid' | 'defend'; // default 'raid' (you attack); 'defend' = raiders hit your town
  readonly repMin?: number;
  readonly repMax?: number;
  /** The base's generated rubble field (part of its stored identity — combat.md §12). The sim
   *  ignores it; the renderer draws it and the deploy check refuses to drop squads onto it. */
  readonly rubble?: readonly BaseRubble[];
}

/** Parts one surviving attacker hauls out of a raid (combat.md §9 — the scavenger axis). Tunable. */
export const CARRY_CAP = 10;
/** Parts a destroyed building drops: ~its footprint's worth of bio+water+mech (mirrors the client's
 *  size-based mix, ≈3.5×n), plus a rich bonus on the central HQ/Well. Tunable. */
export const lootDrop = (n: number, central: boolean): number => Math.round(3.5 * n) + (central ? 10 : 0);

/** Outcome of a finished raid (combat.md §9: win = you got at least EVEN, rep ≥ 0). Loot is the
 *  scavenger axis: survivors carry the drop out (`carried = min(dropped, survivors × CARRY_CAP)`),
 *  so casualties cost both the unit AND its haul. Efficiency (ticks, per-event timing) is the AI's
 *  axis — read it from the transcript, never from the human score. */
export interface BattleResult {
  readonly win: boolean;
  readonly rep: number;
  readonly casualties: number; // attackers lost (permanent)
  readonly survivors: number; // attackers alive at the end — they carry the loot
  readonly lootDropped: number; // parts the wreckage yielded
  readonly lootCarried: number; // parts actually hauled out (capped by survivors × CARRY_CAP)
  readonly lootItems: ItemCost; // DEFAULT haul (salvage.md §2): raid = first `survivors` parts in destruction order (player may re-allocate on the victory screen); defence = everything, automatically
  readonly lootOrder: readonly string[]; // EVERY part found on the field, one entry per part, in destruction order — the victory screen allocates from this
  readonly structuresDestroyed: number;
  /** True when EVERY structure fell — a razed camp leaves the region map (owner, 2026-07-03). */
  readonly cleared: boolean;
  readonly ticks: number;
}

export interface SimBuilding {
  readonly type: string; // catalog/raider building type
  readonly name: string; // display name (hover infobox)
  readonly tier: number;
  readonly drops: ItemCost; // this instance's "Dropped Parts" (frozen in the snapshot; {} = none)
  readonly cx: number;
  readonly cy: number;
  readonly n: number;
  hp: number;
  readonly maxHp: number;
  readonly armor: number;
  readonly repWeight: number;
  readonly weapon?: Weapon;
  readonly central: boolean;
  cooldown: number;
  alive: boolean;
  destroyedTick: number; // tick it fell (−1 while alive) — orders the loot pass ("first razed, first looted")
}
export interface SimFighter {
  readonly id: number;
  fx: number;
  fy: number;
  hp: number;
  readonly stats: UnitStats;
  readonly projectile: ProjectileKind | null; // ranged throw this; null = melee contact hit
  readonly squad: number; // the deploy squad this fighter belongs to (orders are per squad, §7)
  target: number; // index into buildings, -1 = IDLE (deployed squads stand until ordered)
  cooldown: number;
  alive: boolean;
}
/** A projectile in flight. Homes on its target entity; lands damage on arrival (t≥1); fizzles if the
 *  target dies mid-flight. Flight time = launch iso-screen distance ÷ kind speed (deterministic). */
export interface SimProjectile {
  readonly kind: ProjectileKind;
  readonly fromX: number; // world-space muzzle origin (for the renderer's arc)
  readonly fromY: number;
  readonly toFighter: SimFighter | null;
  readonly toBuilding: SimBuilding | null;
  readonly damage: number;
  readonly armorPen: number;
  readonly dist: number;
  t: number;
  readonly step: number;
}

/** Live simulation state. Created by {@link initBattle}, advanced one tick by {@link stepBattle}. */
export interface BattleState {
  tick: number;
  pool: number;
  deaths: number;
  nextId: number;
  readonly mode: 'raid' | 'defend';
  readonly repMin: number;
  readonly repMax: number;
  attackersTotal: number; // raiders the log will spawn (informational; set by the driver — NOT used for rep)
  focusIdx: number; // legacy whole-army focus (kept for a SELECT ALL later); orders are per squad
  nextSquad: number; // squad ids are sequential per spawn/deploy — deterministic across replays
  centralIdx: number; // index of the base's heart, or -1
  readonly buildings: SimBuilding[];
  fighters: SimFighter[];
  readonly projectiles: SimProjectile[];
  done: boolean;
  result: BattleResult | null;
  events?: BattleEvent[]; // opt-in OUTPUT transcript (initBattle {record:true}); undefined = off → zero alloc
}

function resolve(b: BattleBuilding): { n: number; hp: number; armor: number; repWeight: number; name: string; weapon?: Weapon } {
  const tier = b.tier ?? 1;
  const weapon = WEAPON_FOR[b.type];
  if (isBuildingType(b.type)) {
    const def = BUILDINGS[b.type];
    const n = def.footprint;
    const name = def.tiers[Math.min(tier, def.tiers.length) - 1]?.name ?? b.type;
    return { n, hp: buildingMaxHealth(b.type, tier), armor: 0, repWeight: n, name, ...(weapon ? { weapon } : {}) };
  }
  const r = RAIDER[b.type];
  const n = r?.n ?? 2;
  return { n, hp: r?.hp ?? 500, armor: 0, repWeight: n, name: r?.name ?? b.type, ...(weapon ? { weapon } : {}) };
}

/** Build a fresh battle state from a base + the attacker's unit budget (pool). Pass `{record:true}` to
 *  capture the {@link BattleEvent} transcript (for replay/tests/AI); omit it in the hot AI loop. */
export function initBattle(base: BattleBase, pool: number, opts?: { record?: boolean }): BattleState {
  const buildings: SimBuilding[] = base.buildings.map((b) => {
    const r = resolve(b);
    return {
      type: b.type,
      name: r.name,
      tier: b.tier ?? 1,
      drops: b.drops ?? {},
      cx: b.gx + (r.n - 1) / 2,
      cy: b.gy + (r.n - 1) / 2,
      n: r.n, hp: r.hp, maxHp: r.hp, armor: r.armor, repWeight: r.repWeight,
      ...(r.weapon ? { weapon: r.weapon } : {}),
      central: b.central ?? false,
      cooldown: 0, alive: true, destroyedTick: -1,
    };
  });
  return {
    tick: 0, pool, deaths: 0, nextId: 1,
    mode: base.mode ?? 'raid',
    repMin: base.repMin ?? DEFAULT_REP_MIN,
    repMax: base.repMax ?? DEFAULT_REP_MAX,
    attackersTotal: 0,
    focusIdx: -1,
    nextSquad: 0,
    centralIdx: buildings.findIndex((b) => b.central),
    buildings, fighters: [], projectiles: [],
    done: false, result: null,
    ...(opts?.record ? { events: [] as BattleEvent[] } : {}),
  };
}

/** Spawn `count` attackers clustered on (gx,gy) — Scouts in a raid, weak tutorial Raiders in defence.
 *  Does NOT touch the pool (used by replay/playback where the command log is authoritative). */
export function spawnAt(s: BattleState, gx: number, gy: number, count: number): number[] {
  const defending = s.mode === 'defend';
  const stats = defending ? TUTORIAL_RAIDER : unitStats('skirmisher', 1);
  const projectile = PROJECTILE_FOR_CATEGORY['skirmisher'] ?? null;
  const ids: number[] = [];
  const squad = s.nextSquad++; // one drop = one squad, slotted in deploy order (combat.md §7)
  for (let i = 0; i < count; i++) {
    const id = s.nextId++;
    ids.push(id);
    s.fighters.push({ id, fx: gx + ((i % 3) - 1) * 0.5, fy: gy + (Math.floor(i / 3) - 1) * 0.5, hp: stats.health, stats, projectile, squad, target: -1, cooldown: 0, alive: true });
    if (s.events) s.events.push({ t: s.tick, k: 'spawn', id, gx, gy });
  }
  return ids;
}

/** Deploy up to `count` units from the pool (live raid / AI). Returns the spawned ids. */
export function deploySquad(s: BattleState, gx: number, gy: number, count: number): number[] {
  const n = Math.min(Math.max(0, Math.trunc(count)), s.pool);
  const ids = spawnAt(s, gx, gy, n);
  s.pool -= n;
  return ids;
}

/** SELECT ALL semantics: every alive attacker retargets `idx` immediately. (Per-squad play uses
 *  {@link orderSquad}; this survives for the bottom bar's SELECT ALL button.) */
export function setFocus(s: BattleState, idx: number): void {
  if (idx >= 0 && !s.buildings[idx]?.alive) idx = -1;
  s.focusIdx = idx;
  if (idx >= 0) for (const f of s.fighters) if (f.alive) f.target = idx;
}

/** ORDER a squad at a building (combat.md §7): members path there and engage; when it falls the
 *  squad goes idle again and awaits the next order — no auto-retarget. */
export function orderSquad(s: BattleState, squad: number, idx: number): void {
  if (!s.buildings[idx]?.alive) return;
  let any = false;
  for (const f of s.fighters) if (f.alive && f.squad === squad) { f.target = idx; any = true; }
  if (any && s.events) s.events.push({ t: s.tick, k: 'order', squad, dst: idx });
}

/** v1 heuristic COMMANDER for the sim-driven side (defend-mode raiders): every squad with no order
 *  charges the nearest standing building to its centroid (ties by lowest index). A pure function of
 *  state — replays regenerate identical orders, nothing needs recording. The neuroevolution
 *  commander (ai-attacker-brain.md, separate effort) replaces this behind the same
 *  {@link orderSquad} socket. */
function commandIdleSquads(s: BattleState): void {
  const acc = new Map<number, { x: number; y: number; n: number; idle: boolean }>();
  for (const f of s.fighters) {
    if (!f.alive) continue;
    let a = acc.get(f.squad);
    if (!a) { a = { x: 0, y: 0, n: 0, idle: true }; acc.set(f.squad, a); }
    a.x += f.fx; a.y += f.fy; a.n++;
    if (f.target >= 0) a.idle = false;
  }
  for (const [squad, a] of acc) {
    if (!a.idle) continue;
    const idx = nearestAlive(s, a.x / a.n, a.y / a.n);
    if (idx >= 0) orderSquad(s, squad, idx);
  }
}

/** Movement speed (tiles/sec) for a fighter, honouring the defend-mode tutorial-raider override. */
function fighterSpeed(s: BattleState, f: SimFighter): number {
  return s.mode === 'defend' ? TUTORIAL_RAIDER_SPEED_TPS : speedTilesPerSec(f.stats);
}

function nearestAlive(s: BattleState, fx: number, fy: number): number {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < s.buildings.length; i++) {
    const b = s.buildings[i]!;
    if (!b.alive) continue;
    const d = (b.cx - fx) ** 2 + (b.cy - fy) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
function nearestFighter(s: BattleState, gx: number, gy: number, range: number): SimFighter | null {
  let best: SimFighter | null = null, bestD = range * range;
  for (const f of s.fighters) {
    if (!f.alive) continue;
    const d = (gx - f.fx) ** 2 + (gy - f.fy) ** 2;
    if (d <= bestD) { bestD = d; best = f; }
  }
  return best;
}

/** Screen position of a projectile's homing target (matches BattleStage's muzzle/aim offsets). */
function aimPoint(toFighter: SimFighter | null, toBuilding: SimBuilding | null): { x: number; y: number } {
  if (toFighter && toFighter.alive) { const s = gridToScreen(toFighter.fx, toFighter.fy); return { x: s.x, y: s.y - 12 }; }
  if (toBuilding && toBuilding.alive) { const s = gridToScreen(toBuilding.cx, toBuilding.cy); return { x: s.x, y: s.y - toBuilding.n * 20 }; }
  return { x: 0, y: 0 };
}
function launchProjectile(s: BattleState, fromX: number, fromY: number, toFighter: SimFighter | null, toBuilding: SimBuilding | null, damage: number, armorPen: number, kind: ProjectileKind): void {
  const t0 = aimPoint(toFighter, toBuilding);
  const dist = Math.max(1, Math.hypot(t0.x - fromX, t0.y - fromY));
  const step = PROJECTILE[kind].speed / (TICK_HZ * dist);
  s.projectiles.push({ kind, fromX, fromY, toFighter, toBuilding, damage, armorPen, dist, t: 0, step });
}
function updateProjectiles(s: BattleState): void {
  for (let i = s.projectiles.length - 1; i >= 0; i--) {
    const p = s.projectiles[i]!;
    p.t += p.step;
    if (p.t < 1) continue;
    if (p.toFighter && p.toFighter.alive) {
      const dmg = Math.max(1, p.damage - Math.max(0, p.toFighter.stats.armor - p.armorPen));
      p.toFighter.hp -= dmg;
      if (s.events) s.events.push({ t: s.tick, k: 'hit', dst: p.toFighter.id, dstKind: 'unit', dmg, hpLeft: Math.max(0, Math.round(p.toFighter.hp)) });
      if (p.toFighter.hp <= 0 && p.toFighter.alive) {
        p.toFighter.alive = false; s.deaths++;
        if (s.events) s.events.push({ t: s.tick, k: 'death', id: p.toFighter.id });
      }
    } else if (p.toBuilding && p.toBuilding.alive) {
      const dmg = Math.max(1, p.damage - Math.max(0, p.toBuilding.armor - p.armorPen));
      p.toBuilding.hp -= dmg;
      if (s.events) s.events.push({ t: s.tick, k: 'hit', dst: s.buildings.indexOf(p.toBuilding), dstKind: 'building', dmg, hpLeft: Math.max(0, Math.round(p.toBuilding.hp)) });
      if (p.toBuilding.hp <= 0) destroyBuilding(s, p.toBuilding);
    }
    s.projectiles.splice(i, 1);
  }
}

function destroyBuilding(s: BattleState, b: SimBuilding): void {
  b.alive = false;
  b.hp = 0;
  b.destroyedTick = s.tick;
  if (s.events) s.events.push({ t: s.tick, k: 'destroy', building: s.buildings.indexOf(b) });
  if (s.focusIdx >= 0 && s.buildings[s.focusIdx] === b) s.focusIdx = -1;
}

/** Reputation. RAID: lerp(repMin, repMax, weighted fraction destroyed) — start at repMin, climb by
 *  destroying. DEFEND (owner, 2026-07-04): start FULL at repMax and fall ONLY as YOUR buildings are
 *  lost — dead raiders don't score; it's purely "how much of my town still stands". Symmetric to the
 *  raid: repMax − range·lostFrac, so a spotless defence reads +repMax and a total wipe reads repMin.
 *  Losing the central (well/HQ) is an instant rout to repMin. */
export function battleRep(s: BattleState): number {
  if (s.mode === 'defend') {
    if (s.centralIdx >= 0 && !s.buildings[s.centralIdx]!.alive) return s.repMin;
    let total = 0, lost = 0;
    for (const b of s.buildings) { total += b.repWeight; if (!b.alive) lost += b.repWeight; }
    const lostFrac = total > 0 ? lost / total : 0;
    return Math.round(s.repMax - lostFrac * (s.repMax - s.repMin));
  }
  let total = 0, gone = 0;
  for (const b of s.buildings) { total += b.repWeight; if (!b.alive) gone += b.repWeight; }
  const frac = total > 0 ? gone / total : 0;
  return Math.round(s.repMin + (s.repMax - s.repMin) * frac);
}

/** Advance the sim exactly one 20 Hz tick. `canReinforce` = true while more attackers may still arrive
 *  (live: pool>0; replay: unfired commands remain) — a raid is only "repelled" once they can't. */
export function stepBattle(s: BattleState, canReinforce = true): void {
  if (s.done) return;
  s.tick++;
  const dt = TICK_SECONDS;

  // attackers are COMMAND-DRIVEN (combat.md §7): deployed squads stand idle until ordered, and go
  // idle again when their ordered target falls (no auto-run). The sim-driven side
  // (defend-mode raiders) gets orders from the built-in commander; the player's squads are ordered
  // from the UI / command log.
  if (s.mode === 'defend') commandIdleSquads(s);
  for (const f of s.fighters) {
    if (!f.alive) continue;
    if (f.target >= 0 && !s.buildings[f.target]!.alive) f.target = -1; // target fell → await orders
    const b = f.target >= 0 ? s.buildings[f.target]! : null;
    if (!b) continue; // idle — holds its drop point
    const dist = Math.sqrt((b.cx - f.fx) ** 2 + (b.cy - f.fy) ** 2);
    const rt = rangeTiles(f.stats);
    const reach = b.n / 2 + (rt <= 1 ? 0.7 : rt); // melee presses against the base (no throwing gap)
    if (dist <= reach) {
      f.cooldown -= dt;
      if (f.cooldown <= 0) {
        f.cooldown += 1 / f.stats.fireRate;
        if (f.projectile) {
          const from = gridToScreen(f.fx, f.fy);
          launchProjectile(s, from.x, from.y - 14, null, b, f.stats.damage, f.stats.armorPen, f.projectile);
          if (s.events) s.events.push({ t: s.tick, k: 'fire', src: f.id, srcKind: 'unit', dst: f.target, proj: f.projectile });
        } else {
          const dmg = damagePerHit(f.stats, b.armor); // melee contact hit
          b.hp -= dmg;
          if (s.events) s.events.push({ t: s.tick, k: 'hit', dst: f.target, dstKind: 'building', dmg, hpLeft: Math.max(0, Math.round(b.hp)), src: f.id });
          if (b.hp <= 0) destroyBuilding(s, b);
        }
      }
    } else {
      // walk toward the rounded footprint centre (matches the renderer's path node)
      const tx = Math.round(b.cx), ty = Math.round(b.cy);
      const dgx = tx - f.fx, dgy = ty - f.fy;
      const d = Math.sqrt(dgx * dgx + dgy * dgy);
      if (d > 1e-4) {
        const stepT = fighterSpeed(s, f) * dt;
        if (d <= stepT) { f.fx = tx; f.fy = ty; } else { f.fx += (dgx / d) * stepT; f.fy += (dgy / d) * stepT; }
      }
    }
  }

  // defenders: towers lob a stone at the nearest attacker in range — damage lands on impact
  for (const b of s.buildings) {
    if (!b.alive || !b.weapon) continue;
    b.cooldown -= dt;
    const target = nearestFighter(s, b.cx, b.cy, b.weapon.range);
    // cooldowns never BANK: idle decay stops at 0 (combat.md §6.4). Unclamped, a tower idle for 30 s
    // owed 30 s of credit and machine-gunned a stone EVERY TICK on first acquisition until it was
    // repaid (the "ghosted first shot + instant second" — owner, 2026-07-03). While engaged the
    // fractional remainder below 0 survives ticks, keeping the sustained rate exact.
    if (!target) {
      if (b.cooldown < 0) b.cooldown = 0;
      continue;
    }
    if (b.cooldown <= 0) {
      b.cooldown += 1 / b.weapon.fireRate;
      const c = gridToScreen(b.cx, b.cy);
      launchProjectile(s, c.x, c.y - b.n * 40, target, null, b.weapon.damage, b.weapon.armorPen, b.weapon.projectile);
      if (s.events) s.events.push({ t: s.tick, k: 'fire', src: s.buildings.indexOf(b), srcKind: 'tower', dst: target.id, proj: b.weapon.projectile });
    }
  }

  updateProjectiles(s);

  // drop the dead (stable order preserved)
  if (s.fighters.some((f) => !f.alive)) {
    let w = 0;
    for (let r = 0; r < s.fighters.length; r++) { const f = s.fighters[r]!; if (f.alive) s.fighters[w++] = f; }
    s.fighters.length = w;
  }

  // end conditions (combat.md §9)
  if (s.mode === 'defend' && s.centralIdx >= 0 && !s.buildings[s.centralIdx]!.alive) return finish(s);
  if (s.buildings.every((b) => !b.alive)) return finish(s);
  if (!canReinforce && s.fighters.length === 0) return finish(s); // raid repelled / attack spent
  if (s.tick >= TOTAL_TICKS) return finish(s);
}

/** END ATTACK (canonical UI; owner, 2026-07-03): resolve a LIVE raid right now with the current
 *  reputation deciding victory (rep ≥ 0 = win). The ✕ / END ATTACK never abandons a battle — it
 *  calls the fight where it stands and shows the status panel. */
export function endAttack(s: BattleState): void {
  if (!s.done) finish(s);
}

function finish(s: BattleState): void {
  s.done = true;
  const rep = battleRep(s);
  const win = rep >= 0; // "at least got even" (combat.md §9)
  let lootDropped = 0;
  // Every named part found on the field, ONE ENTRY PER PART, in DESTRUCTION ORDER ("first razed,
  // first looted" — ties broken by building index; both are deterministic sim state).
  const lootOrder: string[] = [];
  const dead = s.buildings.filter((b) => !b.alive).sort((a, b) => a.destroyedTick - b.destroyedTick || s.buildings.indexOf(a) - s.buildings.indexOf(b));
  for (const b of dead) {
    lootDropped += lootDrop(b.n, b.central);
    for (const [id, qty] of Object.entries(b.drops)) for (let i = 0; i < qty; i++) lootOrder.push(id);
  }
  const survivors = s.mode === 'raid' ? s.fighters.length : 0; // defend-mode survivors are raiders, not looters
  const lootCarried = Math.min(lootDropped, survivors * CARRY_CAP);
  // Named parts (salvage.md §2, owner 2026-07-02): ATTACK — each survivor hauls ONE part home; the
  // DEFAULT allocation takes the first `survivors` parts in destruction order (the PLAYER may
  // re-allocate on the victory screen — needed-first pre-fill + steppers — before banking).
  // DEFENCE — it's your own ground: everything on the field is collected automatically.
  const lootItems: Record<string, number> = {};
  const takeable = s.mode === 'raid' ? lootOrder.slice(0, survivors) : lootOrder;
  for (const id of takeable) lootItems[id] = (lootItems[id] ?? 0) + 1;
  s.result = {
    win, rep, casualties: s.deaths, survivors, lootDropped, lootCarried, lootItems, lootOrder,
    structuresDestroyed: dead.length, cleared: dead.length === s.buildings.length, ticks: s.tick,
  };
  if (s.events) s.events.push({ t: s.tick, k: 'end', rep, win, ticks: s.tick });
}

/** FNV-1a hash of the current state — for detecting determinism drift between client & server. */
export function hashBattle(s: BattleState): number {
  let h = 0x811c9dc5;
  const mix = (v: number): void => { h = Math.imul(h ^ (v | 0), 0x01000193) >>> 0; };
  mix(s.tick); mix(s.deaths); mix(battleRep(s)); mix(s.fighters.length);
  for (const b of s.buildings) { mix(Math.round(b.hp)); mix(b.alive ? 1 : 0); }
  return h >>> 0;
}

/** A commander decision: drop `count` units at (gx,gy), or null to wait this decision tick. */
export interface DeployAction { readonly gx: number; readonly gy: number; readonly count: number; }
export type Policy = (s: Readonly<BattleState>) => DeployAction | null;

/** Run a full headless episode driven by a policy (the AI regime). Returns result + determinism hash +
 *  the replayable command log the policy produced (combat.md §2). */
export function runEpisode(base: BattleBase, pool: number, policy: Policy): { result: BattleResult; hash: number; log: BattleCommand[] } {
  const s = initBattle(base, pool);
  const log: BattleCommand[] = [];
  while (!s.done) {
    if (s.tick % DECISION_INTERVAL === 0 && s.pool > 0) {
      const a = policy(s);
      if (a && a.count > 0) {
        const ids = deploySquad(s, a.gx, a.gy, a.count);
        if (ids.length > 0) log.push({ tick: s.tick, side: 'atk', unitIds: ids, gx: a.gx, gy: a.gy });
      }
    }
    stepBattle(s, s.pool > 0);
  }
  return { result: s.result!, hash: hashBattle(s), log };
}

/** Re-run a stored command log (replay / server verification / defence). Same sim → identical hash.
 *  `{record:true}` also returns the deterministic {@link BattleEvent} transcript (for tests / a battle
 *  summary / AI analysis). */
export function runReplay(base: BattleBase, commands: readonly BattleCommand[], opts?: { record?: boolean }): { result: BattleResult; hash: number; events?: BattleEvent[] } {
  const s = initBattle(base, 0, opts);
  s.attackersTotal = commands.reduce((a, c) => a + (c.unitIds?.length ?? 0), 0);
  const cmds = [...commands].sort((a, b) => a.tick - b.tick);
  let ci = 0;
  while (!s.done) {
    while (ci < cmds.length && cmds[ci]!.tick === s.tick) {
      const c = cmds[ci]!;
      if (c.order) orderSquad(s, c.order.squad, c.order.building);
      else if (c.unitIds) spawnAt(s, c.gx ?? 0, c.gy ?? 0, c.unitIds.length);
      ci++;
    }
    stepBattle(s, ci < cmds.length);
  }
  return { result: s.result!, hash: hashBattle(s), ...(s.events ? { events: s.events } : {}) };
}

/** Render a transcript as a human-readable move list — the "chess notation" for a battle. */
export function formatBattle(events: readonly BattleEvent[]): string {
  const out: string[] = [];
  for (const e of events) {
    const at = `t=${String(e.t).padStart(4)}`;
    switch (e.k) {
      case 'spawn': out.push(`${at}  spawn   unit#${e.id} @ ${e.gx},${e.gy}`); break;
      case 'fire': out.push(`${at}  fire    ${e.srcKind}#${e.src} → ${e.srcKind === 'tower' ? 'unit' : 'bldg'}#${e.dst} (${e.proj ?? 'melee'})`); break;
      case 'hit': out.push(`${at}  hit     ${e.dstKind}#${e.dst}  −${e.dmg}  (hp ${e.hpLeft})`); break;
      case 'order': out.push(`${at}  order   squad#${e.squad} → bldg#${e.dst}`); break;
      case 'death': out.push(`${at}  death   unit#${e.id}`); break;
      case 'destroy': out.push(`${at}  destroy bldg#${e.building}`); break;
      case 'end': out.push(`${at}  END     ${e.win ? 'WIN' : 'LOSS'}  rep=${e.rep}  (${e.ticks} ticks)`); break;
    }
  }
  return out.join('\n');
}

/** One drop set for a building instance, rolled deterministically from the WORLD SEED + its
 *  position (same recipe as town rubble, mixed with the seed). "Random but set in stone": the roll
 *  happens once at base GENERATION, is identical on every machine, and never re-rolls — different
 *  WORLDS differ, one world never wavers (salvage.md §2 — no casino). */
const rolledDrops = (worldSeed: number, type: string, gx: number, gy: number): ItemCost =>
  rollDropSet(RAID_DROP_SETS[type] ?? [], ((Math.imul(gx, 374761393) + Math.imul(gy, 668265263)) ^ Math.imul(worldSeed, 2654435761)) >>> 0);

/** A rubble piece in a GENERATED enemy base — part of the base's stored identity (it will live in
 *  the backend's world tables with the buildings). The SIM ignores it entirely: it renders as the
 *  same ruined field the player's own camp sits in, and blocks squad deployment (client-side). */
export interface BaseRubble {
  readonly type: string; // a rubble identity — 1×1 debris (rubble-01…08, machinery-01…04) or a 2×2 SKYLINE shell (building-rubble-2x2-a…d)
  readonly gx: number;
  readonly gy: number;
}

/** mulberry32 — the same tiny deterministic RNG rollDropSet uses, as a stream (base generation only). */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The wasteland reclaims everything: generated enemy bases sit in the SAME ruined field a player
// camp starts in (owner, 2026-07-02). Mostly generic debris, a few special identities + machinery.
const RAIDER_RUBBLE_MIX: readonly string[] = [
  'rubble-01', 'rubble-01', 'rubble-01', 'rubble-02', 'rubble-02', 'rubble-03', 'rubble-03',
  'rubble-07', 'rubble-07', 'rubble-08', 'rubble-08', 'rubble-04', 'rubble-05', 'rubble-06',
  'machinery-01', 'machinery-02', 'machinery-03', 'machinery-04',
];
const RAIDER_RUBBLE_DENSITY = 0.42; // fraction of free cells carrying debris ≈ the home camp's look
const RAIDER_SKYLINE_R = 8.5; // skyline shells only spawn this far (cells) from the camp centre
const RAIDER_CITY_MARGIN = 12; // the dead city continues this many cells past the play grid (fog surround)
const RAIDER_SKYLINE_DENSITY = 0.45; // per-anchor roll; the street rule thins the result, so roll high

/** THE SKYLINE — burnt-out 2×2 building shells crowding a map's outer band, so the horizon feels
 *  walled-in ("you can feel the claustrophobia" — owner art direction, 2026-07-03, from a canonical
 *  reference of the starting camp). Row-major over every 2×2 anchor whose block centre sits ≥ `innerR`
 *  cells from the lens centre (`cx,cy`): free anchors roll against `density` from one seeded stream —
 *  fully deterministic. Shells claim their footprints (no overlaps); callers block those cells before
 *  backfilling 1×1 debris. Art: the high-rise ruin set (2026-07-03) — four tall dead towers with
 *  distinct silhouettes. (The squat battle-wreck set stood in until it landed.) */
export const SKYLINE_TYPES: readonly string[] = ['building-highrise-ruin-2x2-a', 'building-highrise-ruin-2x2-b', 'building-highrise-ruin-2x2-c', 'building-highrise-ruin-2x2-d'];
/** The skyline's ANCHOR — the one tall 4×4 dead tower the low 2×2 shells visually hang off (a ruined
 *  horizon needs a focal silhouette to read as a city, not a rubble strip). */
export const SKYLINE_ANCHOR = 'building-rubble-4x4';
export function generateSkyline(seed: number, cols: number, rows: number, blocked: ReadonlySet<string>, cx: number, cy: number, innerR: number, density = 0.3, anchors = 0, margin = 0): BaseRubble[] {
  const rnd = mulberry(seed ^ 0x5ca11e);
  const shells = new Set<string>(); // claimed shell footprints
  const out: BaseRubble[] = [];
  // CITY STREETS rule (owner, 2026-07-03): every shell keeps ≥1 clear cell between its footprint and
  // any other shell or blocked structure — the gaps read as the dead city's street grid, not a solid
  // wall of towers. The check scans footprint + ring; only the footprint is claimed (streets are
  // shared). `margin` extends the scan past the play grid — the unbuildable fog surround is a city too.
  const fits = (gx: number, gy: number, n: number): boolean => {
    if (gx < -margin || gy < -margin || gx + n > cols + margin || gy + n > rows + margin) return false;
    for (let x = gx - 1; x < gx + n + 1; x++) for (let y = gy - 1; y < gy + n + 1; y++) {
      const k = `${x},${y}`;
      if (shells.has(k) || blocked.has(k)) return false;
    }
    return true;
  };
  const claim = (gx: number, gy: number, n: number): void => {
    for (let x = gx; x < gx + n; x++) for (let y = gy; y < gy + n; y++) shells.add(`${x},${y}`);
  };
  // anchors first (they're the hardest to fit): each picks uniformly among EVERY legal band spot,
  // so different worlds hang their skyline off a different corner of the map
  for (let a = 0; a < anchors; a++) {
    const spots: [number, number][] = [];
    for (let gy = -margin; gy + 4 <= rows + margin; gy++) for (let gx = -margin; gx + 4 <= cols + margin; gx++) {
      if (Math.hypot(gx + 1.5 - cx, gy + 1.5 - cy) >= innerR && fits(gx, gy, 4)) spots.push([gx, gy]);
    }
    if (!spots.length) break; // no room left — a smaller map just goes anchorless
    const [gx, gy] = spots[Math.floor(rnd() * spots.length)]!;
    claim(gx, gy, 4);
    out.push({ type: SKYLINE_ANCHOR, gx, gy });
  }
  for (let gy = -margin; gy + 2 <= rows + margin; gy++) {
    for (let gx = -margin; gx + 2 <= cols + margin; gx++) {
      if (Math.hypot(gx + 0.5 - cx, gy + 0.5 - cy) < innerR) continue; // keep the playfield open
      if (!fits(gx, gy, 2) || rnd() >= density) continue;
      claim(gx, gy, 2);
      out.push({ type: SKYLINE_TYPES[Math.floor(rnd() * SKYLINE_TYPES.length)]!, gx, gy });
    }
  }
  return out;
}

/** Scatter the rubble field for a generated base: the SKYLINE's 2×2 shells claim the outer band
 *  first, then every free cell OUTSIDE the buildings' footprints (+1-cell breathing ring) rolls
 *  against the density, row-major, from one seeded stream — fully deterministic, so the stored
 *  world and every client render agree forever. */
function generateBaseRubble(worldSeed: number, cols: number, rows: number, buildings: readonly BattleBuilding[]): BaseRubble[] {
  const blocked = new Set<string>();
  for (const b of buildings) {
    const n = SPRITE_N[b.type] ?? 2;
    for (let gy = b.gy - 1; gy < b.gy + n + 1; gy++) for (let gx = b.gx - 1; gx < b.gx + n + 1; gx++) blocked.add(`${gx},${gy}`);
  }
  const out: BaseRubble[] = [];
  for (const s of generateSkyline(worldSeed, cols, rows, blocked, (cols - 1) / 2, (rows - 1) / 2, RAIDER_SKYLINE_R, RAIDER_SKYLINE_DENSITY, 1, RAIDER_CITY_MARGIN)) {
    out.push(s);
    const n = s.type === SKYLINE_ANCHOR ? 4 : 2;
    for (let x = s.gx; x < s.gx + n; x++) for (let y = s.gy; y < s.gy + n; y++) blocked.add(`${x},${y}`);
  }
  const rnd = mulberry(worldSeed ^ 0x5eed0f);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (blocked.has(`${gx},${gy}`)) continue;
      if (rnd() >= RAIDER_RUBBLE_DENSITY) continue;
      out.push({ type: RAIDER_RUBBLE_MIX[Math.floor(rnd() * RAIDER_RUBBLE_MIX.length)]!, gx, gy });
    }
  }
  // the DEAD CITY's floor (owner, 2026-07-03: "leave no tile not covered"): EVERY out-of-grid cell in
  // the margin that isn't under a skyline shell carries debris — 100% coverage, no density roll. The
  // in-grid field keeps its 42% (bare patches there are deploy space, not holes in the world).
  const fill = mulberry(worldSeed ^ 0xf111);
  for (let gy = -RAIDER_CITY_MARGIN; gy < rows + RAIDER_CITY_MARGIN; gy++) {
    for (let gx = -RAIDER_CITY_MARGIN; gx < cols + RAIDER_CITY_MARGIN; gx++) {
      if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) continue;
      if (blocked.has(`${gx},${gy}`)) continue;
      out.push({ type: RAIDER_RUBBLE_MIX[Math.floor(fill() * RAIDER_RUBBLE_MIX.length)]!, gx, gy });
    }
  }
  return out;
}
/** Footprint sizes of the raider building types (generation-side copy of the render registry). */
const SPRITE_N: Record<string, number> = { 'building-raider-hq': 4, 'building-raider-gas-station': 2, 'building-raider-defense-tower': 2 };

/** Seeded camp layout (✨ combat.md §12): the HQ anchors the middle band with jitter; each satellite
 *  rejection-samples a spot with a ONE-CELL gap to everything placed and a two-cell border. Every
 *  seed is a genuinely different battlefield — same seed, byte-identical layout (the artifact
 *  contract). A deterministic row-major scan backstops rejection (can't fail on a 20×20). */
function layoutCamp(seed: number, kinds: readonly string[], cols: number, rows: number): { type: string; gx: number; gy: number }[] {
  const rand = mulberry(seed ^ 0xba5eca);  // its own stream — the drop/rubble rolls keep theirs
  const placed: { gx: number; gy: number; n: number }[] = [];
  const clashes = (gx: number, gy: number, n: number): boolean =>
    placed.some((p) => gx < p.gx + p.n + 1 && gx + n + 1 > p.gx && gy < p.gy + p.n + 1 && gy + n + 1 > p.gy);
  const out: { type: string; gx: number; gy: number }[] = [];
  for (const type of kinds) {
    const n = SPRITE_N[type] ?? 2;
    const lo = 2, hiX = cols - 2 - n, hiY = rows - 2 - n;
    let gx = -1, gy = -1;
    if (placed.length === 0) { // the HQ leads the kinds list: the middle band, jittered
      gx = lo + 4 + Math.floor(rand() * (hiX - lo - 7));
      gy = lo + 4 + Math.floor(rand() * (hiY - lo - 7));
    } else {
      for (let t = 0; t < 60 && gx < 0; t++) {
        const cx = lo + Math.floor(rand() * (hiX - lo + 1));
        const cy = lo + Math.floor(rand() * (hiY - lo + 1));
        if (!clashes(cx, cy, n)) { gx = cx; gy = cy; }
      }
      if (gx < 0) { // rejection exhausted → first legal cell, row-major (deterministic backstop)
        outer: for (let cy = lo; cy <= hiY; cy++) {
          for (let cx = lo; cx <= hiX; cx++) if (!clashes(cx, cy, n)) { gx = cx; gy = cy; break outer; }
        }
      }
    }
    placed.push({ gx, gy, n });
    out.push({ type, gx, gy });
  }
  return out;
}

/** Axle's raider camp (combat.md §12) — HQ (central) + gas stations + defense towers, LAID OUT from
 *  the seed: a respawned camp is a genuinely different battlefield, not the old one with new debris
 *  (owner, 2026-07-03). Every building rolls ONE of its type's RAID_DROP_SETS from (worldSeed,
 *  position), then the base is frozen. Today the seed is per-save (IsoStage); when the Postgres
 *  backend owns world state, the same function runs server-side and the artifact persists. */
export function makeRaiderBase(worldSeed: number): BattleBase {
  const cols = 20, rows = 20;
  const spots = layoutCamp(worldSeed, [
    'building-raider-hq',
    'building-raider-gas-station', 'building-raider-gas-station',
    'building-raider-defense-tower', 'building-raider-defense-tower',
  ], cols, rows);
  const buildings = spots.map((s, i) => ({
    ...s, ...(i === 0 ? { central: true } : {}),
    drops: rolledDrops(worldSeed, s.type, s.gx, s.gy),
  }));
  // the camp sits in the same ruined field a player's camp does — generated WITH the base, so the
  // backend stores one artifact (layout + drops + rubble) and every client renders it identically
  return { cols, rows, buildings, rubble: generateBaseRubble(worldSeed, cols, rows, buildings) };
}

/** RAIDER STAGING — the world's second raid site (region map): a forward supply camp, smaller and
 *  poorer than Axle's warcamp. HQ + one or two fuel dumps (seed decides) + one tower, seed-laid like
 *  Axle's. The field is salted so its debris doesn't mirror Axle's cell-for-cell. */
export function makeStagingCamp(worldSeed: number): BattleBase {
  const salted = (worldSeed ^ 0x57a9) >>> 0;
  const cols = 20, rows = 20;
  const kinds = [
    'building-raider-hq', // every raider base HAS an HQ (owner, 2026-07-03) — the central
    'building-raider-gas-station',
    ...(mulberry(salted ^ 0xf00d)() < 0.5 ? ['building-raider-gas-station'] : []),
    'building-raider-defense-tower',
  ];
  const spots = layoutCamp(salted, kinds, cols, rows);
  const buildings = spots.map((s, i) => ({
    ...s, ...(i === 0 ? { central: true } : {}),
    drops: rolledDrops(salted, s.type, s.gx, s.gy),
  }));
  return { cols, rows, buildings, rubble: generateBaseRubble(salted, cols, rows, buildings) };
}

/** The seed-0 camp — the fixed reference instance (tests, tools, docs examples). */
export const DEMO_RAIDER_BASE: BattleBase = makeRaiderBase(0);

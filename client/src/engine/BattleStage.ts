import { Application, Container, Sprite, Graphics, Text, Assets, Texture, Rectangle } from 'pixi.js';
import {
  gridToScreen, screenToGrid, depthKey, HALF_W, HALF_H, TICK_HZ, TOTAL_TICKS, PROJECTILE,
  initBattle, deploySquad, spawnAt, orderSquad, stepBattle, battleRep, endAttack as simEndAttack,
  DEMO_RAIDER_BASE as SIM_DEMO_RAIDER_BASE, ITEMS, itemIconPath, TOWER_WEAPON,
} from '@wn/shared';
import type { BattleState, SimBuilding, SimFighter, SimProjectile, ProjectileKind, BattleBuilding, BattleCommand, BaseRubble } from '@wn/shared';
import { buildGroundLayer, fogTint } from './GroundLayer';
import type { FogLens } from './GroundLayer';
import { clampCam, wheelZoom } from './IsoCamera';
import { SPRITES, spriteKey, spriteN, isRubble, buildObjectLayer } from './ObjectLayer';
import type { WorldObject } from './ObjectLayer';
import { buildDecalLayer } from './DecalLayer';
import type { Decal } from './DecalLayer';
import { buildGrimeLayer } from './GrimeLayer';
import { buildRoadLayerMasked } from './RoadLayer';
import type { RoadTune } from './RoadLayer';
import { loadCharacterSheet } from './CharacterSheet';
import type { CharacterSheet } from './CharacterSheet';
import { Unit } from './Unit';
import { FxSystem } from './fx/Particles';
import { SpoilsFx } from './fx/Spoils';

// Fog of war — same algorithm as the home IsoStage (see GroundLayer.fogTint), but a battle map's
// lens is FIXED and tight: an enemy camp (or your town under attack) should feel closed-in, matching
// the home clearing at Town Hall tier 1 rather than the old wide-open 14.
const FOG_MARGIN = 12; // matches RAIDER_CITY_MARGIN: dirt ends where the dead city's floor ends
const FOG_INSET = 1;
const FOG_BAND = 3;
const RAID_REVEAL = 12; // lens radius (cells) from the map centre — the camp centre for generated bases

// Camera pan/zoom rules come from IsoCamera.ts — THE CAMERA RULESET, shared by every isometric
// screen (owner, 2026-07-03: one general ruling, never re-specified per screen).

// Fixed-timestep clock + rep bounds now come from @wn/shared (single source of truth for the sim).
const TICK_MS = 1000 / TICK_HZ; // 20 Hz → 50 ms/tick; 5:00 = TOTAL_TICKS = 6000

// BattleCommand comes from @wn/shared (spawn + ORDER rows — combat.md §6/§7); a local duplicate
// silently drifted from the sim once. Re-exported for the UI (CombatShell's scripted waves).
export type { BattleCommand };

// BattleBuilding now comes straight from @wn/shared (the sim's snapshot type — incl. per-instance
// `drops`), so the renderer can't drift from the sim's idea of a building. Re-exported for the UI.
export type { BattleBuilding };

/** Textures carried by a defensive snapshot so the raid scene can render the town's props/decals/roads
 *  without re-loading — these are the SAME URL-cached Texture objects the town loaded (Pixi uploads a
 *  per-renderer GPU copy, so sharing across the two apps is safe as long as neither is destroyed). */
export interface SnapshotTextures {
  readonly object: Record<string, Texture>; // rubble / prop sprites, keyed by spriteKey
  readonly decal: Record<string, Texture>;  // ground decals
  readonly road: Record<number, Texture>;   // road pieces keyed by 4-bit neighbour mask
}

/** The base being raided — a raider camp, another player's colony, OR (mode:'defend') a snapshot of
 *  YOUR OWN town when Axle's Raiders attack it. Same shape either way, so one BattleStage renders/sims
 *  all three (combat.md §2 defenderSnapshot). The `props`/`decals`/`roads`/`tex` fields are only set for
 *  a defensive town snapshot — they reproduce the exact home base "down to the decals". */
export interface BattleBase {
  readonly cols: number;
  readonly rows: number;
  readonly buildings: readonly BattleBuilding[];
  readonly mode?: 'raid' | 'defend';          // default 'raid' (you attack); 'defend' = raiders hit your town
  readonly props?: readonly WorldObject[];     // cosmetic town objects (rubble) — rendered, not attackable
  readonly decals?: readonly Decal[];          // town ground decals
  readonly roads?: readonly string[];          // town road cell keys "gx,gy"
  readonly roadTune?: RoadTune;                // road tile scale/anchor (dialled in on the town grid)
  readonly tex?: SnapshotTextures;             // prop/decal/road textures from the town (shared, URL-cached)
  readonly rubble?: readonly BaseRubble[];     // a GENERATED base's rubble field (combat.md §12; blocks deploys)
}

/** Final result of a raid, emitted when it ends (clock out / field cleared / no units left). The
 *  objective is REPUTATION + RESOURCES, not a kill — `win` just means you ended with positive rep. */
export interface BattleResult {
  readonly win: boolean; // ended with positive reputation ("overpowered your foe")
  readonly rep: number; // final reputation
  readonly casualties: number; // your scouts lost
  readonly unitsKilled: number; // enemy mobile units killed (0 — raider bases are structures only for now)
  readonly structuresDestroyed: number;
  readonly cleared: boolean; // EVERY structure fell — a razed camp leaves the region map
  readonly attackTimeSec: number;
  readonly xp: number;
  readonly resources: { bio: number; water: number; mech: number; gold: number }; // captured from the wreckage
  readonly lootItems: Readonly<Record<string, number>>; // named parts hauled home (raid: ONE per survivor, player-allocated on the victory screen; defence: all — salvage.md §2)
  readonly survivors: number; // attackers alive at the end — the loot-slot budget (one part each)
  readonly lootOrder: readonly string[]; // every part found, one entry per part, in destruction order (allocator input)
}

/** Texture URL for a sprite key (player + raider buildings). The single place the raid scene resolves
 *  art, so a new defender building type is one row here + its catalog/SPRITES entry. */
const BUILDING_TEX_URL: Record<string, string> = {
  townhall: '/sprites/buildings/townhall-t1.png',
  'townhall-t2': '/sprites/buildings/townhall-t2.png',
  dwelling: '/sprites/buildings/dwelling-simple-t1.png',
  farm: '/sprites/buildings/farm-small-t1.png',
  'well-t0': '/sprites/buildings/well-t0.png',
  'well-t1': '/sprites/buildings/well-t1.png',
  'well-t2': '/sprites/buildings/well-t2.png',
  'auxwell-t1': '/sprites/buildings/auxwell-t1.png',
  tower: '/sprites/buildings/stone-tower-t1.png',
  'radio-t1': '/sprites/buildings/radio-transmitter-t1.png',
  mill: '/sprites/buildings/mill-small-t1.png',
  mine: '/sprites/buildings/mine-small-t1.png',
  forge: '/sprites/buildings/forge-t1.png',
  'martial-t1': '/sprites/buildings/martial-hall-t1.png',
  'martial-t2': '/sprites/buildings/martial-hall-t2.png',
  storehouse: '/sprites/buildings/storehouse-t1.png',
  'building-raider-gas-station': '/sprites/buildings/building-raider-gas-station-2x2.png',
  'building-raider-hq': '/sprites/buildings/building-raider-hq-4x4.png',
  'building-raider-defense-tower': '/sprites/buildings/building-raider-defense-tower-2x2.png',
};
/** The generated rubble FIELD of an enemy base (BattleBase.rubble — 1×1 identities, same art the
 *  home town scatters). Loaded once; keyed by the identity type. */
const FIELD_RUBBLE_TEX_URL: Record<string, string> = {};
for (const v of ['01', '02', '03', '04', '05', '06', '07', '08']) FIELD_RUBBLE_TEX_URL[`rubble-${v}`] = `/sprites/terrain/tile-rubble-${v}.png`;
for (const v of ['01', '02', '03', '04']) FIELD_RUBBLE_TEX_URL[`machinery-${v}`] = `/sprites/terrain/tile-machinery-${v}.png`;
// THE SKYLINE's high-rise ruins — tall 2×2 dead towers in the field's outer band (rubble.md §Skyline)
for (const v of ['a', 'b', 'c', 'd']) FIELD_RUBBLE_TEX_URL[`building-highrise-ruin-2x2-${v}`] = `/sprites/buildings/building-highrise-ruin-2x2-${v}.png`;

/** Rubble art swapped in when a building is destroyed. The 4×4 raider-base wreck is reserved for the
 *  HQ; everything else gets one of the 2×2 variants (chosen deterministically — replay-stable). */
const RUBBLE_TEX_URL: Record<string, string> = {
  'building-raider-base-rubble': '/sprites/buildings/building-raider-base-rubble-4x4.png',
  'building-rubble-2x2-a': '/sprites/buildings/building-rubble-2x2-a.png',
  'building-rubble-2x2-b': '/sprites/buildings/building-rubble-2x2-b.png',
  'building-rubble-2x2-c': '/sprites/buildings/building-rubble-2x2-c.png',
  'building-rubble-2x2-d': '/sprites/buildings/building-rubble-2x2-d.png',
  'building-rubble-4x4': '/sprites/buildings/building-rubble-4x4.png', // the SKYLINE's anchor tower
};
const RUBBLE_2X2 = ['building-rubble-2x2-a', 'building-rubble-2x2-b', 'building-rubble-2x2-c', 'building-rubble-2x2-d'];
/** Rubble key for a destroyed building — HQ gets the 4×4 wreck; others a position-hashed 2×2 variant
 *  (deterministic so a replay always shows the same wreckage). */
const rubbleKeyFor = (type: string, gx: number, gy: number): string =>
  type === 'building-raider-hq' ? 'building-raider-base-rubble' : RUBBLE_2X2[Math.abs(gx * 7 + gy * 13) % RUBBLE_2X2.length]!;

/** Draw a projectile's art into a fresh Graphics (local space; arrows/spears point along +x and are
 *  rotated to face their flight in updateProjectiles). Small, readable silhouettes at 128px. */
function drawProjectileShape(kind: ProjectileKind): Graphics {
  const g = new Graphics();
  if (kind === 'stone') {
    g.circle(0, 0, 6).fill({ color: 0x5b544a }).stroke({ width: 1, color: 0x2c2822 }); // dark rock, outlined for contrast
    g.circle(-1.8, -1.8, 2.4).fill({ color: 0x938a7c });                                // lit top
  } else if (kind === 'arrow') {
    g.moveTo(-11, 0).lineTo(8, 0).stroke({ width: 2, color: 0x3f3120 });       // shaft
    g.poly([12, 0, 7, -3, 7, 3]).fill({ color: 0xd7dade }).stroke({ width: 0.75, color: 0x5a5f66 }); // steel head
    g.moveTo(-11, 0).lineTo(-14, -3).moveTo(-11, 0).lineTo(-14, 3).stroke({ width: 1.25, color: 0xd8d2c4 }); // fletching
  } else { // spear — longer + heavier
    g.moveTo(-15, 0).lineTo(11, 0).stroke({ width: 2.5, color: 0x50412f });    // shaft
    g.poly([17, 0, 10, -3.5, 10, 3.5]).fill({ color: 0xccd0d4 }).stroke({ width: 0.75, color: 0x5a5f66 }); // steel tip
  }
  return g;
}

// Weapon / TOWER_WEAPON / WEAPON_FOR and the TUTORIAL_RAIDER probe now come from @wn/shared — the sim
// owns those numbers so the renderer can't drift from it (was the source of the tower-weapon divergence).

/** No-deploy radius (tiles) for a building: a defense tower's weapon range, OR — for the central
 *  Raider HQ / Oasis Well — the SAME radius as a stone tower (owner, 2026-07-04: "raider hq and
 *  oasis well should prevent laying squads around them, same as stone towers"). 0 = deployable up
 *  to its footprint edge. Drives both the rule (canDeployAt) and the red overlay ring. */
const noDeployR = (b: SimBuilding): number => (b.weapon ? b.weapon.range : b.central ? TOWER_WEAPON.range : 0);

/** The tutorial raider camp (combat.md §12) — Axle's HQ flanked by gas stations + defense towers.
 *  The LAYOUT + authored drops live in @wn/shared next to the sim (one copy — a client duplicate
 *  silently lost the HQ's drops once); this is just the shared value typed as the render base. */
export const DEMO_RAIDER_BASE: BattleBase = SIM_DEMO_RAIDER_BASE;
/** A sample player colony — proves the raid scene renders/sims real player buildings (PvP). */
export const DEMO_PLAYER_BASE: BattleBase = {
  cols: 20, rows: 20,
  buildings: [
    { type: 'well', gx: 8, gy: 3, tier: 1, central: true }, // the Oasis Well — the colony's heart
    { type: 'townhall', gx: 8, gy: 8 },
    { type: 'dwelling', gx: 4, gy: 6 },
    { type: 'dwelling', gx: 14, gy: 6 },
    { type: 'auxwell', gx: 3, gy: 11 },
    { type: 'farm', gx: 5, gy: 14 },
    { type: 'tower', gx: 14, gy: 13 },
  ],
};

/** Your 10 starting Scouts in two squads (combat.md §14). */
const DEMO_BATTLE: readonly BattleCommand[] = [
  // KEEP TICK-SORTED (the playback cursor advances on tick equality). Squads are command-driven
  // (combat.md §7) — the demo log orders each drop at a target after it lands.
  { tick: 20, side: 'atk', unitIds: [1, 2, 3, 4, 5], gx: 2, gy: 16 }, // 1.0s — left flank (squad 0)
  { tick: 25, side: 'atk', order: { squad: 0, building: 3 } },        // squad 0 → west tower
  { tick: 80, side: 'atk', unitIds: [6, 7, 8, 9, 10], gx: 6, gy: 18 }, // 4.0s — centre push (squad 1)
  { tick: 85, side: 'atk', order: { squad: 1, building: 0 } },        // squad 1 → the HQ
  { tick: 600, side: 'atk', order: { squad: 0, building: 0 } },
  { tick: 900, side: 'atk', order: { squad: 0, building: 2 } },
  { tick: 900, side: 'atk', order: { squad: 1, building: 1 } },
];

// RENDER VIEWS — the shared @wn/shared battle sim is authoritative for all combat state; these are
// thin views that draw from it. bView is parallel to sim.buildings (by index); fView is keyed by
// fighter id; projView is keyed by the sim projectile object.
/** Render view of a sim building (`this.sim.buildings[i]` ↔ `this.bView[i]`). The standing art is
 *  SLICED into tile-wide screen columns (strip depth — isometric-rendering.md §Depth): one zIndex
 *  per column, keyed by that column's FRONT footprint edge, so a fighter hugging the west wall of
 *  a 4×4 sorts in front of that wall instead of vanishing behind the building's single key. Once
 *  rubbled, the flat wreck is a single sprite again. */
interface BView {
  strips: Sprite[];
  readonly rubbleKey: string; // art swapped in when the sim marks it destroyed
  rubbled: boolean;
}
/** The hover target infobox (the canonical attack-mode tooltip): building name, tier, and the
 *  instance's "Dropped Parts". (x,y) = client px of the pointer. */
export interface HoverTargetView {
  readonly name: string;
  readonly tier: number;
  readonly drops: Readonly<Record<string, number>>;
  readonly x: number;
  readonly y: number;
}
/** One bottom-bar squad chip (combat.md §7): deploy order = slot order; first squad auto-selected. */
export interface SquadView {
  readonly id: number;
  readonly alive: number;
  readonly selected: boolean;
}

/** Render view of a sim fighter — the colonist/raider sprite that follows the sim's fx,fy. */
interface FView {
  readonly unit: Unit;
  gx: number; // last rendered position (for facing)
  gy: number;
}
/** Render view of a sim projectile. The sim owns spawn/progress/impact at 20 Hz; the VIEW moves
 *  every render frame by interpolating between the last two sim ticks (prevT→curT), so flight is
 *  smooth and trails can be laid by DISTANCE instead of stamped at tick teleports — the systemic
 *  fix for the bead-chain trails every tower's first shot showed (owner, 2026-07-03). */
interface PView {
  readonly gfx: Graphics;
  lastX: number; // last homing screen point (fizzle fallback once the target dies)
  lastY: number;
  prevT: number; // sim flight progress at the previous tick (render interpolates prev→cur)
  curT: number;  // sim flight progress at the latest tick
  trailAcc: number; // px travelled since the last trail puff (distance-metered emitter carry)
}

/** Trail puff spacing (px of travel per puff). Distance-based, so a fast arrow and a slow stone both
 *  lay an even ribbon — emission rate follows speed, never the sim tick. */
const TRAIL_SPACING: Record<ProjectileKind, number> = { stone: 7, arrow: 26, spear: 26 }; // stone 7 ≈ the puff's birth radius, so even the trail HEAD overlaps into a ribbon

/**
 * The raid/battle scene — a self-contained isometric view of the base being attacked, be it a RAIDER
 * camp or another PLAYER's colony (it's data-driven by a {@link BattleBase} snapshot). Runs the
 * playback driver + a minimal combat sim: a deterministic fixed-timestep clock consumes a tick-stamped
 * command log; deployed Scouts (drawn with the colonist sprite) path to the nearest building and
 * attack it with their `units.ts` stats; buildings have HP, are destroyed at 0, and award reputation
 * (combat.md §8–§9). Reuses the shared iso math, fog and rig.
 */
export class BattleStage {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly objectLayer = new Container();
  private readonly decalLayer = new Container();  // town ground decals (defensive snapshot only)
  private readonly roadLayer = new Container();   // town roads (defensive snapshot only)
  private readonly grimeLayer = new Container();  // dust/grime stains under the rubble field (GrimeLayer.ts)
  private grimeTex: Texture | null = null;
  // (fighters + corpses live INSIDE objectLayer — one depth-sorted scene with the buildings)
  private readonly projectileLayer = new Container();
  private readonly fx = new FxSystem(); // render-only particle FX (trails/impacts/explosions — particle-fx.md §5)
  private readonly spoils = new SpoilsFx(this.fx); // field loot + "+N" floaters (shared with the town — salvage.md §2)
  private readonly partTex: Record<string, Texture> = {}; // item icons (loaded once for the field loot)
  private readonly resTex: Record<string, Texture> = {};  // bio/water/mech icons for the floaters
  private readonly healthLayer = new Graphics(); // hp bars over damaged buildings + fighters (coloured by mode)
  private cam = { x: 0, y: 0, zoom: 1 };
  private camPan: { fromX: number; fromY: number; toX: number; toY: number; fromZ: number; toZ: number; t: number; dur: number } | null = null; // optional one-shot cinematic pan (+zoom)
  private readonly cineUnits: Unit[] = []; // intro-only idle figures (NOT sim fighters — pure set dressing)
  private drag: { sx: number; sy: number; cx: number; cy: number; moved: boolean } | null = null;
  private host: HTMLDivElement | null = null;
  private sheet: CharacterSheet | null = null;        // player Scouts (attackers in a raid)
  private raiderSheet: CharacterSheet | null = null;  // Axle's Raiders (attackers when defending the home base)
  private cols = 20;
  private rows = 20;
  // one fixed lens on the map centre (an enemy camp — or your town under attack — feels closed-in);
  // rebuilt by buildField when the map size changes
  private lenses: FogLens[] = [];
  private readonly fog = (gx: number, gy: number): number => fogTint(gx, gy, FOG_BAND, FOG_INSET, this.lenses);

  // model — the shared deterministic sim owns all combat state (buildings/fighters/projectiles/rep/…).
  private sim: BattleState = initBattle(DEMO_RAIDER_BASE, 0);
  private readonly bView: BView[] = [];               // parallel to sim.buildings by index
  private readonly fView = new Map<number, FView>();  // by sim fighter id
  private readonly projView = new Map<SimProjectile, PView>();
  private readonly corpses: Sprite[] = [];      // fallen scouts left on the field for the raid
  private readonly focusGround = new Graphics(); // red footprint UNDER the focused building
  private readonly focusTarget = new Graphics(); // red target reticle OVER the focused building
  private readonly hoverG = new Graphics(); // soft red on-hover footprint — the attack counterpart of the town's yellow select hover
  private readonly deployLayer = new Graphics(); // tower no-deploy rings + the hovered-tile validity marker
  private hoverCell: { gx: number; gy: number } | null = null;
  private readonly rubbleTex: Record<string, Texture> = {};
  private readonly fieldRubbleTex: Record<string, Texture> = {}; // the generated rubble-field identities
  private rubbleCells = new Set<string>(); // "gx,gy" cells the base's rubble occupies (deploys refused)
  private readonly buildingTex: Record<string, Texture> = {}; // all building art, kept for field rebuilds
  private dirtTex: Texture | null = null;
  private groundLayer: Container | null = null;
  private base: BattleBase = DEMO_RAIDER_BASE; // last base built — re-used when the raid is reopened

  // playback clock
  private commands: readonly BattleCommand[] = [];
  private cmdIdx = 0; // cursor into `commands` (playback path)
  private acc = 0;
  private playing = false;
  private evCursor = 0; // transcript read position — new events since last step drive the strike FX
  private lastRep = NaN;
  private lastResult: BattleResult | null = null; // the finished outcome (for force-resolving a closed replay)

  // interactive deployment (live raid): the pool lives on the sim; `staged` is UI-only
  private live = false;
  private engaged = false; // live raid: the clock + sim hold until the player's first squad is deployed
  private staged = 0;
  private log: BattleCommand[] = []; // records live deploys → a replayable command log

  /** Seconds remaining on the battle clock (5:00 → 0:00), pushed each tick. */
  onTime?: (secondsLeft: number) => void;
  /** Current reputation delta, pushed when it changes. */
  onRep?: (rep: number) => void;
  /** Fired once when the raid ends. */
  onResult?: (result: BattleResult) => void;
  /** Deployment state for the deploy card: how many are staged to drop + how many remain in the pool. */
  onDeploy?: (staged: number, pool: number) => void;
  /** Hovered enemy building (attack-mode target infobox: name, tier, Dropped Parts — combat.md §7),
   *  or null when the pointer leaves it / it falls. (x,y) = client px of the pointer (tooltip anchor). */
  onHoverTarget?: (view: HoverTargetView | null) => void;
  private hoverIdx = -1;
  /** Squad chips for the bottom bar (live raid): deploy order, alive counts, selection. */
  onSquads?: (view: SquadView[]) => void;
  private selSquad = -1; // the squad orders go to; first deploy auto-selects
  private lastSquadSig = '';

  async init(host: HTMLDivElement, base: BattleBase = DEMO_RAIDER_BASE): Promise<void> {
    (window as unknown as Record<string, unknown>)['__wnBattle'] = this; // dev probe (same convention as __wn)
    this.host = host;
    this.cols = base.cols;
    this.rows = base.rows;
    await this.app.init({ background: '#14130f', resizeTo: host, antialias: false, roundPixels: true });
    host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.fx.init(this.app.renderer); // generate the particle textures once

    const bKeys = Object.keys(BUILDING_TEX_URL); // load ALL building art once, so any base can be (re)built
    const rubbleKeys = Object.keys(RUBBLE_TEX_URL);
    const fieldKeys = Object.keys(FIELD_RUBBLE_TEX_URL); // the generated bases' rubble-field identities
    const partIds = Object.keys(ITEMS).filter((id) => ITEMS[id]!.hasIcon); // field-loot icons
    const resIds = ['biological', 'water', 'mechanical'];
    const [dirt, sheet, raiderSheet, buildingTex, rubbleTex, fieldTex, partTex, resTex] = await Promise.all([
      Assets.load<Texture>('/sprites/terrain/ground-dirt.png'),
      loadCharacterSheet('/sprites/units/unit-scout-t1.png'),  // your Scouts (attackers in a raid)
      loadCharacterSheet('/sprites/units/unit-raider-t1.png'), // Axle's Raiders (attackers when defending)
      Promise.all(bKeys.map((k) => Assets.load<Texture>(BUILDING_TEX_URL[k]!))),
      Promise.all(rubbleKeys.map((k) => Assets.load<Texture>(RUBBLE_TEX_URL[k]!))),
      Promise.all(fieldKeys.map((k) => Assets.load<Texture>(FIELD_RUBBLE_TEX_URL[k]!))),
      Promise.all(partIds.map((id) => Assets.load<Texture>(itemIconPath(id)))),
      Promise.all(resIds.map((r) => Assets.load<Texture>(`/sprites/icons/icon-resource-${r}.png`))),
    ]);
    dirt.source.scaleMode = 'nearest';
    this.dirtTex = dirt;
    this.grimeTex = await Assets.load<Texture>('/sprites/decals/grime-stamp.png'); // LINEAR — soft feathered rim
    this.sheet = sheet;
    this.raiderSheet = raiderSheet;
    bKeys.forEach((k, i) => { const t = buildingTex[i]!; t.source.scaleMode = 'nearest'; this.buildingTex[k] = t; });
    rubbleKeys.forEach((k, i) => { const t = rubbleTex[i]!; t.source.scaleMode = 'nearest'; this.rubbleTex[k] = t; });
    fieldKeys.forEach((k, i) => { const t = fieldTex[i]!; t.source.scaleMode = 'nearest'; this.fieldRubbleTex[k] = t; });
    partIds.forEach((id, i) => { this.partTex[id] = partTex[i]!; });
    resIds.forEach((r, i) => { this.resTex[r] = resTex[i]!; });

    this.buildField(base);
    this.bindInput();
    this.app.ticker.add(this.onTick);
    if (import.meta.env.DEV) (window as unknown as { __wnBattle?: BattleStage }).__wnBattle = this; // dev inspect
  }

  /** (Re)build the field for `base`: ground + buildings + empty unit/projectile layers, centred. Safe to
   *  call again on reopen — clears the prior field first, so a REUSED stage starts clean. */
  private buildField(base: BattleBase): void {
    this.base = base;
    this.cols = base.cols;
    this.rows = base.rows;
    for (const v of this.fView.values()) v.unit.sprite.destroy();
    this.fView.clear();
    for (const pv of this.projView.values()) pv.gfx.destroy();
    this.projView.clear();
    for (const s of this.corpses) s.destroy();
    this.corpses.length = 0;
    for (const v of this.bView) for (const s of v.strips) s.destroy();
    this.bView.length = 0;
    this.spoils.clear();
    this.objectLayer.removeChildren(); // objects + fighters + corpses — the whole sorted scene
    this.decalLayer.removeChildren();
    this.roadLayer.removeChildren();
    this.projectileLayer.removeChildren();
    this.healthLayer.clear();
    this.world.removeChildren();
    this.groundLayer?.destroy({ children: true });

    this.lenses = [{ cx: (this.cols - 1) / 2, cy: (this.rows - 1) / 2, r: RAID_REVEAL }];
    this.groundLayer = buildGroundLayer(this.dirtTex!, this.cols, this.rows, FOG_MARGIN, FOG_BAND, FOG_INSET, this.lenses);
    this.world.addChild(this.groundLayer);
    // grime/dust under the rubble — same treatment as the town, fog-tinted so it fades with the ground
    // toward the arena's dark rim (above ground, below decals/objects). Two rubble sources: an enemy
    // camp's GENERATED field (base.rubble) on offense, and the player's own scatter (base.props, the
    // scavengeable piles) in a DEFENSIVE replay — both get a stain so the debris reads glued down.
    if (this.grimeTex) {
      const gcells = [
        ...(base.rubble ?? []).map((r) => ({ gx: r.gx, gy: r.gy, n: SPRITES[r.type]?.n ?? 1 })),
        ...(base.props ?? [])
          .filter((o): o is WorldObject & { kind: 'sprite' } => o.kind === 'sprite' && isRubble(o.type))
          .map((o) => ({ gx: o.gx, gy: o.gy, n: spriteN(o.type, o.tier) })),
      ];
      // Rebuild + attach unconditionally (buildGrimeLayer clears when empty): world.removeChildren above
      // already detached the layer, and a guard here would leave it orphaned on a rubble-free base.
      buildGrimeLayer(gcells, this.grimeTex, this.fog, this.grimeLayer);
      this.world.addChild(this.grimeLayer);
    }
    // Defensive snapshot: reproduce the home base's cosmetics (decals + roads) beneath the buildings,
    // via the SAME shared builders the town uses — so the field is the player's exact base. (v1: props
    // render as one layer under the buildings; fine for the tutorial layout where rubble rings the plaza.)
    if (base.tex) {
      if (base.decals?.length) this.decalLayer.addChild(buildDecalLayer([...base.decals], base.tex.decal, this.fog));
      if (base.roads?.length) this.roadLayer.addChild(buildRoadLayerMasked(new Set(base.roads), base.tex.road, base.roadTune));
    }
    this.world.addChild(this.decalLayer); // cosmetic decals: above dirt, below roads/objects
    this.world.addChild(this.roadLayer);  // roads: above decals, below objects
    this.world.addChild(this.focusGround); // red focus footprint — on the ground, under the buildings
    this.spoils.scene = this.objectLayer; // spoil icons join the sorted scene (depth = landing cell)
    // ONE depth-sorted scene: props, rubble field, buildings, fighters and corpses all share
    // objectLayer with zIndex = their depth key, so a skyline tower SOUTH of a camp building
    // occludes it and a fighter walking behind a wall disappears behind it (isometric-rendering.md
    // §Depth). A nested sub-container can't interleave — everything goes in flat, via `into`.
    this.objectLayer.sortableChildren = true;
    if (base.tex && base.props?.length) buildObjectLayer([...base.props], base.tex.object, this.fog, this.objectLayer);
    // a GENERATED base's rubble field (combat.md §12) — the cells also refuse squad drops (canDeployAt)
    this.rubbleCells = new Set<string>();
    for (const r of base.rubble ?? []) {
      const n = SPRITES[r.type]?.n ?? 1; // SKYLINE shells are 2×2 — block the whole footprint
      for (let x = r.gx; x < r.gx + n; x++) for (let y = r.gy; y < r.gy + n; y++) this.rubbleCells.add(`${x},${y}`);
    }
    if (base.rubble?.length) {
      buildObjectLayer(
        base.rubble.map((r) => ({ kind: 'sprite' as const, type: r.type, gx: r.gx, gy: r.gy })),
        { ...this.fieldRubbleTex, ...this.rubbleTex }, this.fog, this.objectLayer, // rubbleTex adds the 2×2 skyline shells
      );
    }
    // Build the authoritative sim from the DRAWABLE buildings, then one sprite view per sim building
    // (aligned by index) — filtering keeps sim.buildings ↔ bView in lock-step. The client records
    // the transcript and uses it as the FX event bus (melee strikes carry their attacker's id).
    const drawable = base.buildings.filter((b) => this.buildingTex[spriteKey(b.type, b.tier ?? 1)]);
    this.sim = initBattle({ ...base, buildings: drawable }, 0, { record: true }); // pool set later by startLive/play
    this.evCursor = 0;
    for (let i = 0; i < drawable.length; i++) this.bView.push(this.makeBuildingView(drawable[i]!, this.sim.buildings[i]!));
    this.world.addChild(this.objectLayer);
    this.world.addChild(this.projectileLayer); // stones/arrows/spears in flight, above everything
    this.fx.clear(); // a fresh field starts with clean air
    this.world.addChild(this.fx.layer); // particle FX (trails/impacts/explosions) over the projectiles
    this.guideG.visible = this.guideCell !== null;
    this.world.addChild(this.guideG); // the tutorial's blue chevron, above the field
    this.world.addChild(this.healthLayer); // hp bars over damaged buildings + fighters
    this.world.addChild(this.spoils.floaterLayer); // "+N" resource gains, above the bars
    this.world.addChild(this.hoverG); // soft red hover footprint, under the committed-focus reticle
    this.world.addChild(this.focusTarget); // red focus target — over everything
    this.world.addChild(this.deployLayer); // deploy rings + hover marker (toggled while staging)
    this.hoverCell = null;
    this.focusGround.visible = false;
    this.focusTarget.visible = false;
    this.hoverG.visible = false;
    this.deployLayer.visible = false;
    this.centerOn(this.cols / 2, this.rows / 2);
    this.applyCamera();
  }

  /** Hide the raid WITHOUT destroying its renderer: stop the loop and detach the canvas, but keep the
   *  Pixi app alive for reuse. Destroying a 2nd WebGL app irreparably corrupts the town renderer in
   *  Pixi v8 (see destroy()/guardTeardownError) — reusing one app sidesteps that entirely. */
  close(): void {
    this.playing = false;
    this.emitHover(-1, 0, 0); // drop any lingering target tooltip
    this.fx.clear();
    this.spoils.clear();
    this.app.stop();
    if (this.host && this.app.canvas.parentElement === this.host) this.host.removeChild(this.app.canvas);
    this.host = null;
  }

  /** Re-show a previously closed raid in a fresh host: re-attach the canvas, resize, rebuild the field,
   *  resume the loop. The caller then (re)starts the raid via startLive(). */
  reopen(host: HTMLDivElement, base: BattleBase = DEMO_RAIDER_BASE): void {
    this.host = host;
    host.appendChild(this.app.canvas);
    this.app.resizeTo = host; // re-point auto-resize at the new host, then size to it now
    this.app.renderer.resize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
    this.buildField(base);
    this.app.start();
  }

  /** Build the sprite VIEW for a sim building (footprint/hp/weapon already resolved by the sim).
   *  The art goes in as tile-wide COLUMN STRIPS, each depth-keyed by its column's front footprint
   *  edge (fighters at a side wall sort in front of it — the single-key 4×4 swallowed them). */
  private makeBuildingView(b: BattleBuilding, sb: SimBuilding): BView {
    const key = spriteKey(b.type, b.tier ?? 1);
    const def = SPRITES[key]!; // guaranteed — buildField only passes drawable buildings
    const n = sb.n;
    const p = gridToScreen(sb.cx, sb.cy);
    let tint = 0xffffff;
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) tint = Math.min(tint, this.fog(b.gx + dx, b.gy + dy));
    const tex = this.buildingTex[key]!;
    const left = p.x - def.canvasW / 2;
    const top = p.y - (def.canvasH - n * 32); // == the old anchor math, as a top-left corner
    const d0 = b.gx + b.gy; // north-corner depth
    const strips: Sprite[] = [];
    for (let x0 = 0; x0 < def.canvasW; x0 += HALF_W) {
      const w = Math.min(HALF_W, def.canvasW - x0);
      const s = new Sprite(new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x + x0, tex.frame.y, w, tex.frame.height) }));
      s.position.set(left + x0, top);
      s.tint = tint;
      // column offset from the footprint centre in cells; the front edge loses 1 depth per cell
      // off-centre, clamped at the side corners (art overhang keeps the corner's key)
      const sc = Math.abs((x0 + w / 2 - def.canvasW / 2) / HALF_W);
      s.zIndex = d0 + 2 * (n - 1) - Math.min(n - 1, sc);
      this.objectLayer.addChild(s);
      strips.push(s);
    }
    return { strips, rubbleKey: rubbleKeyFor(b.type, b.gx, b.gy), rubbled: false };
  }

  /** Clear the field + reset the clock (shared by playback and live raids). buildField already built a
   *  fresh `sim` (buildings at full HP, tick 0); here we just clear units/projectiles + the clock. */
  private resetRun(): void {
    this.lastSquadSig = ''; // never dedupe across battles — an identical first deploy must still emit
    for (const v of this.fView.values()) { this.objectLayer.removeChild(v.unit.sprite); v.unit.sprite.destroy(); }
    this.fView.clear();
    for (const pv of this.projView.values()) { this.projectileLayer.removeChild(pv.gfx); pv.gfx.destroy(); }
    this.projView.clear();
    for (const s of this.corpses) { this.objectLayer.removeChild(s); s.destroy(); }
    this.corpses.length = 0;
    this.fx.clear();
    this.spoils.clear();
    this.cmdIdx = 0;
    this.acc = 0;
    this.playing = true;
    this.lastRep = NaN;
    this.selSquad = -1; // fresh run — the first deploy re-selects
    this.lastSquadSig = '';
    this.drawOrderMarker();
    this.onTime?.(TOTAL_TICKS / TICK_HZ);
    this.emitRep();
  }

  /** Start (or restart) playback of a command log. Defaults to the built-in demo battle. */
  play(commands: readonly BattleCommand[] = DEMO_BATTLE): void {
    this.live = false;
    this.resetRun();
    this.commands = [...commands].sort((a, b) => a.tick - b.tick);
    this.sim.attackersTotal = commands.reduce((s, c) => s + (c.unitIds?.length ?? 0), 0); // defence: rep = fraction repelled
  }

  /** Start a LIVE raid — the clock runs and you deploy your `pool` units by clicking the field. */
  startLive(pool: number): void {
    this.live = false; // suppress the playback lose-check while we reset
    this.resetRun();
    this.commands = [];
    this.log = [];
    this.sim.pool = pool;
    this.staged = 0;
    this.engaged = false; // clock holds at the start until the first squad lands
    this.live = true;
    this.emitDeploy();
  }

  /** Stage (or unstage) `d` units for the next drop; clamped to the remaining pool. */
  stage(d: number): void {
    this.staged = Math.max(0, Math.min(this.sim.pool, this.staged + d));
    this.emitDeploy();
  }
  /** Stage the entire remaining pool (the "+ MAX" button). */
  stageMax(): void {
    this.staged = this.sim.pool;
    this.emitDeploy();
    if (this.staged > 0) this.onTutorial?.('staged');
  }
  /** Cancel the staged squad (Escape — exit deploy/"mouse" mode back to select/pan). */
  clearStaged(): void {
    if (this.staged === 0) return;
    this.staged = 0;
    this.emitDeploy();
  }
  /** True while a squad is staged (the cursor is in deploy/"mouse" mode). */
  hasStaged(): boolean {
    return this.staged > 0;
  }
  private emitDeploy(): void {
    this.onDeploy?.(this.staged, this.sim.pool);
    this.drawDeployOverlay(); // show the tower rings while a squad is staged, hide them otherwise
    if (this.host) this.host.style.cursor = this.staged > 0 ? 'crosshair' : '';
  }

  /** The replayable command log of this raid (live deploys recorded tick-stamped). */
  getLog(): readonly BattleCommand[] {
    return this.log;
  }

  // --- tutorial hooks (BattleTutorial director) — the stage only REPORTS moments and POINTS at
  // cells; all sequencing lives in the director class (owner, 2026-07-04: keep main classes clean).
  /** Fired at tutorial-relevant moments: scouts staged / squad deployed / squad ordered / structure killed. */
  onTutorial: ((ev: 'staged' | 'deployed' | 'ordered' | 'kill') => void) | null = null;
  private readonly guideG = new Graphics();
  private guideCell: { gx: number; gy: number } | null = null;
  private guideT = 0;
  /** Float the blue guide chevron over a field cell (the tutorial's "where the arrow points"). */
  guideAt(gx: number, gy: number): void {
    if (this.guideG.getBounds().width === 0) { // draw once — the town's chevron shape
      this.guideG.poly([-11, -26, 11, -26, 11, -4, 20, -4, 0, 22, -20, -4, -11, -4])
        .fill(0x33a6e8)
        .stroke({ width: 3, color: 0x0e3550, alpha: 0.95 });
    }
    this.guideCell = { gx, gy };
    this.guideG.visible = true;
  }
  hideGuide(): void {
    this.guideCell = null;
    this.guideG.visible = false;
  }
  private bobGuide(dtMs: number): void {
    if (!this.guideCell) return;
    this.guideT += dtMs / 1000;
    const p = gridToScreen(this.guideCell.gx, this.guideCell.gy);
    this.guideG.position.set(p.x, p.y - 70 + Math.sin(this.guideT * 3) * 7);
  }
  /** A good first deploy tile: the valid cell nearest the camp's south approach (the reference
   *  arrow pointed at open ground south of the base). */
  suggestDeploy(): { gx: number; gy: number } | null {
    let cx = this.cols / 2, cy = this.rows / 2;
    if (this.sim.buildings.length) {
      cx = this.sim.buildings.reduce((a, b) => a + b.cx, 0) / this.sim.buildings.length;
      cy = this.sim.buildings.reduce((a, b) => a + b.cy, 0) / this.sim.buildings.length;
    }
    const want = { x: cx, y: Math.min(this.rows - 2, cy + 7) };
    let best: { gx: number; gy: number } | null = null;
    let bestD = Infinity;
    for (let gy = 1; gy < this.rows - 1; gy++) {
      for (let gx = 1; gx < this.cols - 1; gx++) {
        if (!this.canDeployAt(gx, gy)) continue;
        const d = Math.hypot(gx - want.x, gy - want.y);
        if (d < bestD) { bestD = d; best = { gx, gy }; }
      }
    }
    return best;
  }
  /** The tutorial's first order target: the nearest live TOWER to a point (else nearest building). */
  suggestTarget(from: { gx: number; gy: number }): { gx: number; gy: number } | null {
    let best: { gx: number; gy: number } | null = null;
    let bestD = Infinity;
    for (const pass of ['tower', 'any'] as const) {
      for (const b of this.sim.buildings) {
        if (!b.alive) continue;
        if (pass === 'tower' && !b.weapon) continue;
        const d = Math.hypot(b.cx - from.gx, b.cy - from.gy);
        if (d < bestD) { bestD = d; best = { gx: Math.round(b.cx), gy: Math.round(b.cy) }; }
      }
      if (best) return best;
    }
    return best;
  }

  private readonly onTick = (): void => {
    this.updateCamPan(); // cinematic pan advances every frame, independent of the sim clock
    this.bobGuide(this.app.ticker.deltaMS); // tutorial chevron floats even while paused
    // cosmetic clock ≠ sim clock: smoke drifts even while paused/finished. The frame's aging budget
    // is spent in SLICES between catch-up ticks (below) so total aging stays exactly one frame.
    let fxBudget = this.app.ticker.deltaMS;
    if (!this.playing || (this.live && !this.engaged)) { // wait for the first deploy
      this.acc = 0;
      this.fx.update(fxBudget);
      this.spoils.update(fxBudget);
      return;
    }
    this.acc += this.app.ticker.deltaMS;
    this.acc = Math.min(this.acc, TICK_MS * 5); // cap catch-up: a lag spike (or the mount frame) slows the replay, never fast-forwards it
    let first = true;
    while (this.acc >= TICK_MS && this.playing) {
      this.acc -= TICK_MS;
      // a catch-up frame runs several sim ticks at once (mount frame, lag spike, the deploy click's
      // UI jank). Age the particles BETWEEN those ticks — otherwise every trail puff of the burst
      // spawns at age 0 and the stone drags a bead-chain (the "first tower shot" artifact).
      if (!first) {
        const slice = Math.min(TICK_MS, fxBudget);
        this.fx.update(slice);
        this.spoils.update(slice);
        fxBudget -= slice;
      }
      first = false;
      this.step();
    }
    this.renderProjectiles(); // per-FRAME flight + distance-metered trails (sim ticks only bookkeep)
    this.fx.update(fxBudget); // the frame's remaining aging (the whole frame when no tick ran)
    this.spoils.update(fxBudget);
    this.drawBattleHealthBars(); // bars follow the current building/fighter positions
  };

  /** HP bars over anything below full health. Colours read the matchup: YOUR side is friendly-tinted,
   *  the ENEMY is red. DEFEND (raiders hit you): buildings grey (yours) + fighters red (raiders).
   *  RAID (you attack): buildings red (theirs) + fighters green (yours). */
  private drawBattleHealthBars(): void {
    const g = this.healthLayer;
    g.clear();
    const defend = this.sim.mode === 'defend';
    // Friend/foe: YOUR side green, the ENEMY red — for both buildings and units.
    const buildingCol = defend ? 0x46c85a : 0xdc3c2a; // green (yours) vs red (enemy)
    const unitCol = defend ? 0xdc3c2a : 0x46c85a;     // red (raiders) vs green (yours)
    for (const b of this.sim.buildings) {
      if (!b.alive || b.hp >= b.maxHp) continue;
      const back = (b.n - 1) / 2; // footprint back (north) corner = centre minus half the footprint
      const cx = gridToScreen(b.cx, b.cy).x;
      const top = gridToScreen(b.cx - back, b.cy - back).y - HALF_H - 14; // just above the footprint's back corner (same as town)
      this.hpBar(cx, top, b.hp / b.maxHp, buildingCol, 26 + b.n * 8);
    }
    for (const f of this.sim.fighters) {
      if (!f.alive || f.hp >= f.stats.health) continue;
      const p = gridToScreen(f.fx, f.fy);
      this.hpBar(p.x, p.y - 78, f.hp / f.stats.health, unitCol, 20);
    }
  }
  private hpBar(cx: number, y: number, frac: number, color: number, w: number): void {
    const g = this.healthLayer, h = 4, x = cx - w / 2;
    g.rect(x - 1, y - 1, w + 2, h + 2).fill({ color: 0x000000, alpha: 0.6 }); // outline
    g.rect(x, y, w, h).fill({ color: 0x22262b });                             // empty track
    g.rect(x, y, w * Math.max(0, Math.min(1, frac)), h).fill({ color });      // fill
  }

  private step(): void {
    // apply any playback commands due at the current sim tick, then advance one 20 Hz tick
    while (this.cmdIdx < this.commands.length && this.commands[this.cmdIdx]!.tick === this.sim.tick) {
      const c = this.commands[this.cmdIdx]!;
      if (c.order) orderSquad(this.sim, c.order.squad, c.order.building);
      else if (c.unitIds) spawnAt(this.sim, c.gx ?? 0, c.gy ?? 0, c.unitIds.length);
      this.cmdIdx++;
    }
    const canReinforce = this.live ? this.sim.pool > 0 : this.cmdIdx < this.commands.length;
    stepBattle(this.sim, canReinforce);
    this.syncRender();
    this.consumeStrikeEvents(); // melee-impact FX ride the transcript (the sim's own move list)
    this.drawOrderMarker(); // the selected squad's target reticle follows kills/orders
    this.emitSquads();
    this.onTime?.(Math.max(0, (TOTAL_TICKS - this.sim.tick) / TICK_HZ));
    this.emitRep();
    if (this.sim.done) this.end();
  }

  /** Draw the frame from the authoritative sim: rubble dead buildings, spawn/move/retire unit +
   *  projectile sprites so they follow the sim's state (which owns all combat logic). */
  private syncRender(): void {
    if (this.hoverIdx >= 0 && !this.sim.buildings[this.hoverIdx]?.alive) this.emitHover(-1, 0, 0); // hovered target fell
    for (let i = 0; i < this.bView.length; i++) {
      const sb = this.sim.buildings[i]!;
      const v = this.bView[i]!;
      if (!sb.alive && !v.rubbled) { this.rubbleize(v, sb); this.onTutorial?.('kill'); }
    }
    const live = new Set<number>();
    for (const f of this.sim.fighters) {
      if (!f.alive) continue;
      live.add(f.id);
      let v = this.fView.get(f.id);
      if (!v) { v = this.makeFighterView(f); this.fView.set(f.id, v); }
      const vx = f.fx - v.gx, vy = f.fy - v.gy;
      const moving = Math.abs(vx) > 1e-4 || Math.abs(vy) > 1e-4;
      // stance follows the ORDER state (combat.md §7): walking = run, engaging = attack, and a
      // squad holding for orders plays its IDLE loop (every atlas has one — cols 0-3)
      v.unit.renderAt(f.fx, f.fy, vx, vy, moving ? 'run' : f.target >= 0 ? 'attack' : 'idle');
      v.unit.sprite.tint = this.fog(f.fx, f.fy);
      v.gx = f.fx; v.gy = f.fy;
    }
    for (const [id, v] of this.fView) {
      if (live.has(id)) continue;
      this.corpsify(v); // gone from the sim → it died
      this.fView.delete(id);
    }
    const flying = new Set<SimProjectile>();
    for (const p of this.sim.projectiles) {
      flying.add(p);
      let v = this.projView.get(p);
      if (!v) {
        const gfx = drawProjectileShape(p.kind);
        gfx.position.set(p.fromX, p.fromY);
        this.projectileLayer.addChild(gfx);
        const t0 = this.projTargetScreen(p, p.fromX, p.fromY);
        if (p.kind !== 'stone') gfx.rotation = Math.atan2(t0.y - p.fromY, t0.x - p.fromX); // face the target until motion takes over
        // spawned this tick: interpolate from the muzzle (t just advanced its first step)
        v = { gfx, lastX: t0.x, lastY: t0.y, prevT: Math.max(0, p.t - p.step), curT: p.t, trailAcc: 0 };
        this.projView.set(p, v);
        if (p.kind === 'stone') this.fx.stoneLaunch(p.fromX, p.fromY); // the heave off the tower
      } else {
        v.prevT = v.curT; // the render frames between now and the next tick sweep prev→cur
        v.curT = p.t;
      }
    }
    for (const [p, v] of this.projView) {
      if (flying.has(p)) continue;
      // left the sim = it landed (or fizzled on a dead target) → the impact burst at its last point
      if (p.kind === 'stone') this.fx.stoneImpact(v.gfx.x, v.gfx.y);
      else this.fx.dustPuff(v.gfx.x, v.gfx.y, 0.6);
      this.projectileLayer.removeChild(v.gfx); v.gfx.destroy(); this.projView.delete(p);
    }
  }

  /** Fly every projectile view for THIS RENDER FRAME: position = the sim's lob arc evaluated at the
   *  progress interpolated between the last two ticks (render runs one tick behind — invisible), and
   *  the trail is laid by DISTANCE TRAVELLED (TRAIL_SPACING px per puff, walked along the frame's
   *  motion segment). Emission follows speed, never the tick rate — a catch-up burst or a fast arrow
   *  lays the same even ribbon, so the old tick-stamped bead-chain is unreachable by construction. */
  private renderProjectiles(): void {
    const alpha = this.playing ? Math.max(0, Math.min(1, this.acc / TICK_MS)) : 1;
    for (const [p, v] of this.projView) {
      const t = v.prevT + (v.curT - v.prevT) * alpha;
      const tp = this.projTargetScreen(p, v.lastX, v.lastY);
      v.lastX = tp.x; v.lastY = tp.y;
      const px = v.gfx.x, py = v.gfx.y;
      const x = p.fromX + (tp.x - p.fromX) * t;
      const yLine = p.fromY + (tp.y - p.fromY) * t;
      const y = yLine - p.dist * PROJECTILE[p.kind].arc * Math.sin(Math.PI * t); // lob up then down
      v.gfx.position.set(x, y);
      const dx = x - px, dy = y - py;
      const d = Math.hypot(dx, dy);
      if (d < 0.001) continue; // didn't move this frame (paused / between ticks at alpha edges)
      if (p.kind !== 'stone') v.gfx.rotation = Math.atan2(dy, dx); // arrows/spears face their motion
      const sp = TRAIL_SPACING[p.kind];
      for (let along = sp - v.trailAcc; along <= d; along += sp) {
        const f = along / d;
        if (p.kind === 'stone') this.fx.stoneTrail(px + dx * f, py + dy * f);
        else this.fx.streakTrail(px + dx * f, py + dy * f);
      }
      v.trailAcc = (v.trailAcc + d) % sp;
    }
  }

  /** Create the sprite view for a newly-spawned sim fighter (Scout in a raid, Raider when defending). */
  private makeFighterView(f: SimFighter): FView {
    const sheet = (this.sim.mode === 'defend' ? (this.raiderSheet ?? this.sheet) : this.sheet)!;
    const unit = new Unit(sheet, { gx: f.fx, gy: f.fy }); // sim owns movement; Unit's own speed is unused
    unit.sprite.tint = this.fog(f.fx, f.fy);
    this.objectLayer.addChild(unit.sprite); // into the sorted scene — Unit.sync keeps zIndex = fx+fy
    return { unit, gx: f.fx, gy: f.fy };
  }

  /** Swap a destroyed building's sprite for its rubble art (re-anchored to the rubble footprint),
   *  under an explosion scaled by the footprint — the fall reads as a blast, not a texture swap. */
  private rubbleize(v: BView, sb: SimBuilding): void {
    const c = gridToScreen(sb.cx, sb.cy);
    this.fx.explosion(c.x, c.y - sb.n * 14, 0.6 + sb.n * 0.5); // centred on the structure's body, not its feet
    this.spawnWreckSpoils(sb); // parts toss onto the field + the "+N" gain floater (render-only mirror)
    v.rubbled = true;
    const def = SPRITES[v.rubbleKey];
    const tex = this.rubbleTex[v.rubbleKey];
    if (def && tex) {
      // the standing strips fall; the flat wreck is one sprite at the footprint's front key
      const tint = v.strips[0]?.tint ?? 0xffffff;
      for (const s of v.strips) { this.objectLayer.removeChild(s); s.destroy(); }
      const spr = new Sprite(tex);
      spr.anchor.set(0.5, (def.canvasH - def.n * 32) / def.canvasH);
      spr.position.set(c.x, c.y);
      spr.tint = tint;
      spr.zIndex = sb.cx + sb.cy + (sb.n - 1); // south-corner depth (cx+cy = gx+gy+n−1)
      this.objectLayer.addChild(spr);
      v.strips = [spr];
    } else {
      for (const s of v.strips) { s.tint = 0x4a463c; s.alpha = 0.5; } // fallback husk
    }
    // (the order reticle is redrawn every step — a fallen target hides it there)
  }

  /** A fighter left the sim → it died. Play its one-shot death collapse (holds the fallen last frame)
   *  and move it to the corpse layer, below the living. The death anim is cosmetic (Pixi ticker), so it
   *  can't desync the deterministic sim; the OLD behaviour just froze+rotated the last run frame. */
  private corpsify(v: FView): void {
    const s = v.unit.sprite;
    const g = gridToScreen(v.gx, v.gy);
    this.fx.dustPuff(g.x, g.y, 0.8); // ground dust under the collapse
    s.tint = this.fog(v.gx, v.gy);
    s.alpha = 0.95;
    v.unit.playDeath();
    s.zIndex = v.gx + v.gy - 0.3; // stays in the sorted scene, nudged back: it lies flat, the living walk over it
    this.corpses.push(s);
  }

  /** Drain the transcript since the last step and fire the strike FX it describes: a melee `hit`
   *  on a building (it carries the attacker's id) sparks at the point where the fighter meets the
   *  wall. The transcript is the sim's own deterministic move list — the renderer just narrates. */
  private consumeStrikeEvents(): void {
    const ev = this.sim.events;
    if (!ev) return;
    for (; this.evCursor < ev.length; this.evCursor++) {
      const e = ev[this.evCursor]!;
      if (e.k !== 'hit' || e.dstKind !== 'building' || e.src === undefined) continue;
      const f = this.sim.fighters.find((x) => x.id === e.src);
      const b = this.sim.buildings[e.dst];
      if (!f || !b) continue;
      const fp = gridToScreen(f.fx, f.fy);
      const bp = gridToScreen(b.cx, b.cy);
      // strike point: from the fighter toward the building's body, just past the fighter's reach
      this.fx.meleeHit(fp.x + (bp.x - fp.x) * 0.35, fp.y + (bp.y - fp.y) * 0.35 - 14);
    }
  }

  /** Bulk resources one wrecked building yields — the SINGLE formula, used by both the end tally
   *  (buildResult) and the live "+N" floater, so the readout can't drift from the banked total. */
  private static wreckYield(b: SimBuilding): { bio: number; water: number; mech: number } {
    return { bio: b.n, water: Math.round(b.n * 1.5) + (b.central ? 6 : 0), mech: b.n };
  }

  /** A building fell: toss its frozen drop set onto nearby tiles as icon sprites (they stay on the
   *  field — the canonical part crates) and float the attacker's resource gain over the
   *  wreck. RENDER-ONLY: the sim's destruction-ordered loot accounting is the authority. */
  private spawnWreckSpoils(sb: SimBuilding): void {
    const from = gridToScreen(sb.cx, sb.cy);
    let k = 0;
    const toss = (tex: Texture, scale: number) => {
      const ang = 0.7 + k * 2.4; // golden-ish fan: spoils never land on the same spot
      const dist = sb.n / 2 + 0.7 + (k % 3) * 0.45;
      const to = gridToScreen(sb.cx + Math.cos(ang) * dist, sb.cy + Math.sin(ang) * dist);
      this.spoils.toss(tex, scale, from.x, from.y - sb.n * 16, to.x, to.y, k);
      k++;
    };
    for (const [id, qty] of Object.entries(sb.drops)) {
      for (let i = 0; i < qty; i++) {
        const tex = this.partTex[id];
        if (tex) toss(tex, 0.68); // +50% vs the old 0.45 (owner, 2026-07-03); icon not delivered yet → skipped, the results screen still shows the part
      }
    }
    // each resource type in the wreck's yield POPS as its own icon+subtitle (up, then falls to a
    // side) — the ATTACKER's gain only; defence has no live gain (owner, 2026-07-07)
    const y = BattleStage.wreckYield(sb);
    const TONE = { biological: 0xbfe6a8, water: 0x8ec5ec, mechanical: 0xe6a55c } as const; // HUD tones (water reads blue)
    const rows = ([['biological', y.bio], ['water', y.water], ['mechanical', y.mech]] as const).map(([res, n]) => ({ res, amount: n }));
    if (this.sim.mode !== 'defend') {
      let pk = 0;
      for (const r of rows) { const tex = this.resTex[r.res]; if (r.amount > 0 && tex) this.spoils.popGain(tex, TONE[r.res], r.amount, from.x, from.y + sb.n * 8, pk++); }
    }
  }

  /** Screen point a projectile homes on (sim fighter/building), falling back to the last point once dead. */
  private projTargetScreen(p: SimProjectile, lastX: number, lastY: number): { x: number; y: number } {
    if (p.toFighter && p.toFighter.alive) { const s = gridToScreen(p.toFighter.fx, p.toFighter.fy); return { x: s.x, y: s.y - 12 }; }
    if (p.toBuilding && p.toBuilding.alive) { const s = gridToScreen(p.toBuilding.cx, p.toBuilding.cy); return { x: s.x, y: s.y - p.toBuilding.n * 20 }; }
    return { x: lastX, y: lastY };
  }

  /** Grid cell under a screen-space pointer (inverse of the camera transform). */
  private cellFromClient(clientX: number, clientY: number): { gx: number; gy: number } {
    const rect = this.app.canvas.getBoundingClientRect();
    const wx = (clientX - rect.left - this.cam.x) / this.cam.zoom;
    const wy = (clientY - rect.top - this.cam.y) / this.cam.zoom;
    const g = screenToGrid(wx, wy);
    return { gx: Math.round(g.gx), gy: Math.round(g.gy) };
  }

  /** Can a squad be teleported onto (gx,gy)? Open ground only: NOT on a building/rubble footprint, NOT
   *  inside a live defense tower's range ring (range 192 → 3 tiles), NOT on a tile a scout already holds. */
  private canDeployAt(gx: number, gy: number): boolean {
    if (gx < 0 || gy < 0 || gx >= this.cols || gy >= this.rows) return false;
    if (this.rubbleCells.has(`${gx},${gy}`)) return false; // can't teleport a squad INTO a rubble pile
    for (const b of this.sim.buildings) {
      if (Math.abs(gx - b.cx) < b.n / 2 && Math.abs(gy - b.cy) < b.n / 2) return false; // on a building/rubble
      const r = noDeployR(b);
      if (b.alive && r > 0 && Math.hypot(gx - b.cx, gy - b.cy) <= r) return false; // tower ring OR central HQ/Well
    }
    for (const f of this.sim.fighters) {
      if (f.alive && Math.round(f.fx) === gx && Math.round(f.fy) === gy) return false; // occupied
    }
    return true;
  }

  /** Tower no-deploy rings (cyan iso ellipses) + the hovered tile's validity diamond, while staging. */
  private drawDeployOverlay(): void {
    this.deployLayer.clear();
    if (this.staged <= 0) { this.deployLayer.visible = false; return; }
    this.deployLayer.visible = true;
    for (const b of this.sim.buildings) {
      const r = noDeployR(b);
      if (!b.alive || r <= 0) continue;
      const c = gridToScreen(b.cx, b.cy);
      const rw = r * HALF_W * Math.SQRT2, rh = r * HALF_H * Math.SQRT2;
      // no-deploy ring = RED (danger): defense towers AND the central HQ/Well. Cyan is reserved for
      // water-tower ranges (beneficial).
      this.deployLayer.ellipse(c.x, c.y, rw, rh).fill({ color: 0xff3a2a, alpha: 0.1 }).stroke({ width: 2, color: 0xff4030, alpha: 0.75 });
    }
    if (this.hoverCell) {
      const { gx, gy } = this.hoverCell;
      const col = this.canDeployAt(gx, gy) ? 0x5fe06a : 0xff4030;
      const c = gridToScreen(gx, gy);
      this.deployLayer.poly([c.x, c.y - HALF_H, c.x + HALF_W, c.y, c.x, c.y + HALF_H, c.x - HALF_W, c.y])
        .fill({ color: col, alpha: 0.25 }).stroke({ width: 2, color: col, alpha: 0.95 });
    }
  }

  /** Deploy the staged squad at a screen position (a click on the field, live mode only). */
  private deployAt(clientX: number, clientY: number): void {
    if (!this.live || !this.playing || this.staged <= 0 || this.sim.pool <= 0) return;
    const { gx, gy } = this.cellFromClient(clientX, clientY);
    if (!this.canDeployAt(gx, gy)) return; // invalid drop tile — ignore (the hover marker warned in red)
    const n = Math.min(this.staged, this.sim.pool);
    this.engaged = true; // first drop starts the raid clock + the defenders
    const ids = deploySquad(this.sim, gx, gy, n);
    this.staged = 0;
    this.hoverCell = null;
    this.log.push({ tick: this.sim.tick, side: 'atk', unitIds: ids, gx, gy });
    if (this.selSquad < 0) this.selSquad = this.sim.nextSquad - 1; // first squad auto-selects
    this.emitDeploy();
    this.emitSquads();
    this.onTutorial?.('deployed');
  }

  /** A click with no squad staged: ORDER the selected squad at the building under the cursor
   *  (combat.md §7 — deployed squads stand until commanded). Empty ground does nothing. */
  private focusAt(clientX: number, clientY: number): void {
    if (!this.live || !this.playing || this.selSquad < 0) return;
    const rect = this.app.canvas.getBoundingClientRect();
    const wx = (clientX - rect.left - this.cam.x) / this.cam.zoom;
    const wy = (clientY - rect.top - this.cam.y) / this.cam.zoom;
    const g = screenToGrid(wx, wy);
    const idx = this.buildingAt(g.gx, g.gy);
    if (idx < 0) return;
    orderSquad(this.sim, this.selSquad, idx);
    this.log.push({ tick: this.sim.tick, side: 'atk', order: { squad: this.selSquad, building: idx } });
    this.drawOrderMarker();
    this.onTutorial?.('ordered');
  }

  /** Select a squad chip (the bottom bar). Orders from now on go to it; the reticle follows. */
  selectSquad(id: number): void {
    this.selSquad = id;
    this.drawOrderMarker();
    this.emitSquads();
  }

  /** The selected squad's current order target (-1 = idle/awaiting orders). */
  private selectedTarget(): number {
    for (const f of this.sim.fighters) if (f.alive && f.squad === this.selSquad) return f.target;
    return -1;
  }

  /** Push the squad chips when they change (deploys, deaths, selection). */
  private emitSquads(): void {
    if (!this.onSquads) return;
    const alive = new Map<number, number>();
    for (const f of this.sim.fighters) if (f.alive) alive.set(f.squad, (alive.get(f.squad) ?? 0) + 1);
    const view: SquadView[] = [];
    for (let q = 0; q < this.sim.nextSquad; q++) view.push({ id: q, alive: alive.get(q) ?? 0, selected: q === this.selSquad });
    const sig = JSON.stringify(view);
    if (sig === this.lastSquadSig) return;
    this.lastSquadSig = sig;
    this.onSquads(view);
  }

  /** Index of the alive building whose footprint contains grid point (gx,gy), or -1. */
  private buildingAt(gx: number, gy: number): number {
    for (let i = 0; i < this.sim.buildings.length; i++) {
      const b = this.sim.buildings[i]!;
      if (b.alive && Math.abs(gx - b.cx) <= b.n / 2 && Math.abs(gy - b.cy) <= b.n / 2) return i;
    }
    return -1;
  }

  /** Draw (or hide) the red order reticle at the SELECTED squad's current target — pure rendering;
   *  the order itself lives on the sim fighters (combat.md §7). */
  private drawOrderMarker(): void {
    const idx = this.selectedTarget();
    if (idx >= 0 && this.sim.buildings[idx]?.alive) {
      const b = this.sim.buildings[idx]!;
      const n2 = b.n / 2;
      const c = [
        gridToScreen(b.cx - n2, b.cy - n2), gridToScreen(b.cx + n2, b.cy - n2),
        gridToScreen(b.cx + n2, b.cy + n2), gridToScreen(b.cx - n2, b.cy + n2),
      ];
      // red footprint diamond UNDER the building (filled + bright outline so it reads around the base)
      this.focusGround.clear();
      this.focusGround
        .poly([c[0]!.x, c[0]!.y, c[1]!.x, c[1]!.y, c[2]!.x, c[2]!.y, c[3]!.x, c[3]!.y])
        .fill({ color: 0xff2a18, alpha: 0.3 })
        .stroke({ width: 4, color: 0xff4030, alpha: 0.95 });
      this.focusGround.visible = true;
      // red target reticle floating OVER the building (crosshair + a pointer aimed down at it)
      const mid = gridToScreen(b.cx, b.cy);
      const tx = mid.x, ty = mid.y - (b.n * 32 + 44);
      this.focusTarget.clear();
      this.focusTarget.circle(tx, ty, 14).stroke({ width: 3, color: 0xff4030, alpha: 0.98 });
      this.focusTarget
        .moveTo(tx - 22, ty).lineTo(tx - 7, ty).moveTo(tx + 7, ty).lineTo(tx + 22, ty)
        .moveTo(tx, ty - 22).lineTo(tx, ty - 7).moveTo(tx, ty + 7).lineTo(tx, ty + 22)
        .stroke({ width: 3, color: 0xff4030, alpha: 0.98 });
      this.focusTarget.poly([tx - 7, ty + 24, tx + 7, ty + 24, tx, ty + 36]).fill({ color: 0xff4030, alpha: 0.98 });
      this.focusTarget.visible = true;
    } else {
      this.focusGround.visible = false;
      this.focusTarget.visible = false;
    }
  }

  private emitRep(): void {
    const rep = battleRep(this.sim); // reputation (raid lerp / defend repel) lives in the sim
    if (rep !== this.lastRep) { this.lastRep = rep; this.onRep?.(rep); }
  }

  /** END ATTACK (✕ during a live raid; owner, 2026-07-03): resolve NOW — current reputation decides
   *  the verdict (rep ≥ 0 = victory) — and surface the status panel. Never abandons an engaged fight. */
  endAttack(): void {
    if (!this.live || !this.playing || !this.engaged || this.sim.done) return;
    simEndAttack(this.sim);
    this.end();
  }

  /** True once a live raid has deployed (the ✕ must call the fight, not abandon it). */
  hasEngaged(): boolean {
    return this.live && this.engaged;
  }

  private end(): void {
    if (!this.playing) return;
    this.playing = false;
    const result = this.buildResult();
    this.lastResult = result;
    this.clearUnits(); // finishing the mission removes all units from the field (no rubble-kicking)
    this.onResult?.(result);
  }

  /** Fast-forward the deterministic sim to its real end and return the outcome. For closing a replay
   *  EARLY: the raid already happened, so the result is fixed — we just run it out to bank the true loot. */
  forceResolve(): BattleResult | null {
    let guard = 0;
    while (this.playing && guard++ < TOTAL_TICKS * 2) this.step(); // step() calls end() when it finishes
    return this.lastResult;
  }

  /** Tally the battle-details: structures wrecked, time, XP, and resources captured from the wreckage. */
  private buildResult(): BattleResult {
    if (this.sim.mode === 'defend') return this.buildDefendResult();
    let structuresDestroyed = 0, bio = 0, water = 0, mech = 0;
    const gold = 0; // NEVER from battle loot — gold is dispatched ONLY at chapter endings, level-ups, and real-money purchase (owner, 2026-07-02/04; combat.md §9)
    for (const b of this.sim.buildings) {
      if (b.alive) continue;
      structuresDestroyed++;
      const y = BattleStage.wreckYield(b); // same formula the live "+N" floaters showed
      bio += y.bio; water += y.water; mech += y.mech;
    }
    const rep = battleRep(this.sim);
    return {
      win: rep >= 0, // positive reputation = you overpowered them
      rep, casualties: this.sim.deaths, unitsKilled: 0, structuresDestroyed,
      cleared: this.sim.buildings.length > 0 && structuresDestroyed === this.sim.buildings.length,
      attackTimeSec: Math.round(this.sim.tick / TICK_HZ),
      xp: structuresDestroyed * 7 + Math.max(0, rep),
      resources: { bio, water, mech, gold },
      lootItems: this.sim.result?.lootItems ?? {}, // the sim's DEFAULT haul (destruction order, one per survivor)
      survivors: this.sim.result?.survivors ?? 0,
      lootOrder: this.sim.result?.lootOrder ?? [],
    };
  }

  /** Defensive tally (raiders attacked your town): you WIN by keeping the Oasis Well standing. `unitsKilled`
   *  is raiders cut down; `structuresDestroyed` is how many of YOUR buildings fell (the UI relabels it as
   *  losses). Salvage from the fallen raiders is a modest bio/mech haul. */
  private buildDefendResult(): BattleResult {
    let lost = 0;
    for (const b of this.sim.buildings) if (!b.alive) lost++;
    const raidersKilled = this.sim.deaths;
    const rep = battleRep(this.sim);
    const central = this.sim.centralIdx >= 0 ? this.sim.buildings[this.sim.centralIdx]! : null;
    return {
      win: !!central?.alive, // the well still stands = raiders repelled
      rep, casualties: 0, unitsKilled: raidersKilled, structuresDestroyed: lost,
      cleared: false, // defence never razes a raid site
      attackTimeSec: Math.round(this.sim.tick / TICK_HZ),
      xp: raidersKilled * 5 + Math.max(0, rep),
      resources: { bio: raidersKilled, water: 0, mech: Math.round(raidersKilled / 2), gold: 0 }, // salvage the fallen
      lootItems: this.sim.result?.lootItems ?? {}, // defence: everything on your ground is collected automatically
      survivors: 0, // defence has no loot slots — nothing is carried anywhere
      lootOrder: [],
    };
  }

  /** Sweep the field of all fighters, corpses, and projectiles (called when the raid ends). */
  private clearUnits(): void {
    for (const v of this.fView.values()) { this.objectLayer.removeChild(v.unit.sprite); v.unit.sprite.destroy(); }
    this.fView.clear();
    for (const s of this.corpses) { this.objectLayer.removeChild(s); s.destroy(); }
    this.corpses.length = 0;
    for (const pv of this.projView.values()) { this.projectileLayer.removeChild(pv.gfx); pv.gfx.destroy(); }
    this.projView.clear();
    this.deployLayer.clear(); this.deployLayer.visible = false;
    this.healthLayer.clear();
  }

  private centerOn(gx: number, gy: number): void {
    if (!this.host) return;
    const p = gridToScreen(gx, gy);
    this.cam.x = this.host.clientWidth / 2 - p.x * this.cam.zoom;
    this.cam.y = this.host.clientHeight / 2 - p.y * this.cam.zoom;
    this.clampCamera();
  }
  /** Optional one-shot cinematic pan to centre a cell (e.g. the tutorial establishing shot). NOT baked
   *  into the driver — the caller decides whether/where to pan. Player drag/zoom cancels it. */
  panTo(gx: number, gy: number, dur = 1.6): void {
    this.panZoomTo(gx, gy, this.cam.zoom, dur);
  }
  /** Cinematic glide: centre (gx,gy) AND tween the zoom (the intro's pull-back shot). */
  panZoomTo(gx: number, gy: number, zoom: number, dur = 1.6): void {
    if (!this.host) return;
    const p = gridToScreen(gx, gy);
    this.camPan = {
      fromX: this.cam.x, fromY: this.cam.y, fromZ: this.cam.zoom,
      toX: this.host.clientWidth / 2 - p.x * zoom,
      toY: this.host.clientHeight / 2 - p.y * zoom,
      toZ: zoom,
      t: 0, dur,
    };
  }
  private updateCamPan(): void {
    const p = this.camPan;
    if (!p) return;
    p.t = Math.min(1, p.t + (this.app.ticker.deltaMS / 1000) / p.dur);
    const e = p.t < 0.5 ? 2 * p.t * p.t : 1 - ((-2 * p.t + 2) ** 2) / 2; // easeInOutQuad
    this.cam.x = p.fromX + (p.toX - p.fromX) * e;
    this.cam.y = p.fromY + (p.toY - p.fromY) * e;
    this.cam.zoom = p.fromZ + (p.toZ - p.fromZ) * e;
    this.clampCamera(); // even a cinematic glide stays inside the walls
    this.applyCamera();
    if (p.t >= 1) this.camPan = null;
  }

  /** Begin the raid's establishing shot (combat.md §12): camera tight on the enemy central, and
   *  idle raider figures posted around the camp — SET DRESSING, not sim fighters (they vanish in
   *  endIntro; the sim's defenders are untouched, so nothing about the battle changes). */
  beginIntro(): void {
    const central = this.sim.centralIdx >= 0 ? this.sim.buildings[this.sim.centralIdx]! : this.sim.buildings[0];
    if (central) { this.cam.zoom = 2.1; this.centerOn(central.cx, central.cy + 1); this.applyCamera(); }
    const sheet = this.raiderSheet ?? this.sheet;
    if (!sheet) return;
    for (const b of this.sim.buildings) {
      if (this.cineUnits.length >= 4) break;
      const post = { gx: b.cx + b.n / 2 + 0.6, gy: b.cy + b.n / 2 + 0.2 }; // by the building's south corner
      if (this.rubbleCells.has(`${Math.round(post.gx)},${Math.round(post.gy)}`)) continue; // don't stand IN a pile
      const u = new Unit(sheet, post);
      u.sprite.tint = this.fog(post.gx, post.gy);
      this.objectLayer.addChild(u.sprite); // intro extras join the sorted scene like real fighters
      this.cineUnits.push(u);
    }
  }
  /** The pull-back leg of the intro (called after the hold beat). */
  introGlideOut(): void {
    this.panZoomTo(this.cols / 2, this.rows * 0.72, 1, 2.4); // out to the deploy line, zoom 1
  }
  /** End/skip the intro: the extras walk off (vanish) and the camera lands battle-ready. */
  endIntro(): void {
    for (const u of this.cineUnits) { this.objectLayer.removeChild(u.sprite); u.sprite.destroy(); }
    this.cineUnits.length = 0;
    this.camPan = null;
    this.cam.zoom = 1;
    this.centerOn(this.cols / 2, this.rows * 0.72);
    this.applyCamera();
  }
  /** Wall the camera per THE CAMERA RULESET (IsoCamera.ts — same walls as the home town). */
  private clampCamera(): void {
    if (!this.host) return;
    clampCam(this.cam, this.host.clientWidth, this.host.clientHeight, this.cols, this.rows);
  }
  private applyCamera(): void {
    this.world.position.set(this.cam.x, this.cam.y);
    this.world.scale.set(this.cam.zoom);
  }

  private readonly onMove = (e: PointerEvent): void => {
    if (this.drag) {
      this.camPan = null; // player takes control → cancel any cinematic pan
      if (Math.abs(e.clientX - this.drag.sx) > 4 || Math.abs(e.clientY - this.drag.sy) > 4) this.drag.moved = true;
      this.cam.x = this.drag.cx + (e.clientX - this.drag.sx);
      this.cam.y = this.drag.cy + (e.clientY - this.drag.sy);
      this.clampCamera();
      this.applyCamera();
      return;
    }
    if (this.staged > 0) {
      this.hoverCell = this.cellFromClient(e.clientX, e.clientY);
      this.drawDeployOverlay();
      this.emitHover(-1, 0, 0); // deploy staging owns the pointer — no target tooltip
      return;
    }
    this.sweepSpoilsAt(e.clientX, e.clientY); // brushing over a landed spoil pops it (declutter)
    const { gx, gy } = this.cellFromClient(e.clientX, e.clientY);
    this.emitHover(this.buildingAt(gx, gy), e.clientX, e.clientY);
  };

  /** Hover-to-sweep (salvage.md §2): any LANDED spoil icon near the pointer starts its pop-out.
   *  Purely cosmetic — the sim collects everything at battle end regardless. */
  private sweepSpoilsAt(clientX: number, clientY: number): void {
    const rect = this.app.canvas.getBoundingClientRect();
    this.spoils.sweepAt((clientX - rect.left - this.cam.x) / this.cam.zoom, (clientY - rect.top - this.cam.y) / this.cam.zoom);
  }

  /** Push the hovered building's infobox (re-emits while hovering so the tooltip follows the cursor)
   *  and drive the red hover footprint — one hook, so every cleanup path (deploy staging, the target
   *  falling, screen close) clears both together. */
  private emitHover(idx: number, cx: number, cy: number): void {
    this.drawHoverHighlight(idx);
    if (idx < 0) {
      if (this.hoverIdx >= 0) { this.hoverIdx = -1; this.onHoverTarget?.(null); }
      return;
    }
    this.hoverIdx = idx;
    const b = this.sim.buildings[idx]!;
    this.onHoverTarget?.({ name: b.name, tier: b.tier, drops: b.drops, x: cx, y: cy });
  }

  /** Soft red footprint under the cursor — the attack screen's counterpart of the town's yellow
   *  select hover (owner, 2026-07-03; same fill/stroke weights, hostile red). Deliberately fainter
   *  than the focus-fire reticle so the two reds read as "considering" vs "committed". */
  private drawHoverHighlight(idx: number): void {
    const b = idx >= 0 ? this.sim.buildings[idx] : undefined;
    if (!b?.alive) { this.hoverG.visible = false; return; }
    const n2 = b.n / 2;
    const c = [
      gridToScreen(b.cx - n2, b.cy - n2), gridToScreen(b.cx + n2, b.cy - n2),
      gridToScreen(b.cx + n2, b.cy + n2), gridToScreen(b.cx - n2, b.cy + n2),
    ];
    this.hoverG.clear();
    this.hoverG
      .poly([c[0]!.x, c[0]!.y, c[1]!.x, c[1]!.y, c[2]!.x, c[2]!.y, c[3]!.x, c[3]!.y])
      .fill({ color: 0xe0_5a_4a, alpha: 0.16 })
      .stroke({ width: 2.5, color: 0xe0_5a_4a, alpha: 0.9 }); // heavier than the town's yellow — battle art is darker
    this.hoverG.visible = true;
  }
  private readonly onUp = (e: PointerEvent): void => {
    const d = this.drag;
    this.drag = null;
    if (d && !d.moved) {
      if (this.staged > 0) this.deployAt(e.clientX, e.clientY); // staged → a click drops the squad
      else this.focusAt(e.clientX, e.clientY);                  // otherwise → focus-fire the clicked building
    }
  };
  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!wheelZoom(this.cam, e)) return; // THE CAMERA RULESET: cursor-anchored, bounded
    this.camPan = null; // player zoom → cancel any cinematic pan
    this.clampCamera();
    this.applyCamera();
  };
  private bindInput(): void {
    const c = this.app.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => { this.drag = { sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y, moved: false }; });
    c.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
  }

  /** GENUINE teardown only (page unload). During play use close()/reopen() — destroying this 2nd
   *  WebGL app corrupts the town renderer in Pixi v8 (black screen). See the note in combat.md. */
  destroy(): void {
    this.playing = false;
    this.guardTeardownError(); // catch the one-off Pixi teardown render error (see below)
    this.app.stop(); // halt our render/ticker loop before tearing down the renderer
    this.app.ticker.remove(this.onTick);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.app.destroy(true, { children: true });
  }

  /**
   * Teardown safety net for a KNOWN, COSMETIC Pixi v8 error.
   *
   * Symptom: closing the raid throws ONCE — `TypeError: Cannot read properties of null (reading
   * 'clear')` from `DefaultBatcher.break`, via a ticker-driven `Application.render`.
   *
   * Why it happens: the raid screen runs a SECOND WebGL `Application` alongside the always-on town
   * stage (`IsoStage`). Destroying the raid app nulls a Pixi-internal shared batcher for one frame,
   * so the town's very next render throws — then recovers on the following frame. Gameplay is
   * unaffected; this is dev-visible noise, not a crash.
   *
   * We deliberately DON'T fix the root cause (it needs a shared renderer between the two stages, or a
   * Pixi upgrade). The standard mitigations do NOT prevent it — all verified failing: `ticker.stop()`,
   * `app.stop()`, deferred `requestAnimationFrame` destroy, `useLayoutEffect` cleanup, disconnecting
   * `resizeTo`. So instead we install a brief, self-removing global handler that swallows ONLY this
   * exact error (matched narrowly on "reading 'clear'") and logs an explanation, so it never surfaces
   * as a scary uncaught error. If you're reading this because something else broke: this catch is
   * intentionally narrow and self-removes after one second — it is not hiding your bug.
   */
  private guardTeardownError(): void {
    const onError = (e: ErrorEvent): void => {
      const msg = e.error?.message ?? e.message ?? '';
      if (!msg.includes("reading 'clear'")) return; // only OUR known teardown error — never anything else
      e.preventDefault();
      window.removeEventListener('error', onError);
      console.warn(
        "[BattleStage] Suppressed the known one-off Pixi v8 raid-teardown render error " +
        `("${msg}"). Cause: tearing down the raid's 2nd WebGL app nulls a shared batcher for one ` +
        "frame; the town stage recovers next frame, gameplay unaffected. Intentional catch — see " +
        "BattleStage.guardTeardownError() and docs/MECHANICS/combat.md (Teardown note).",
      );
    };
    window.addEventListener('error', onError);
    setTimeout(() => window.removeEventListener('error', onError), 1000); // self-remove if it never fires
  }
}

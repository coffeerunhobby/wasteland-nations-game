import { Application, Assets, Container, Graphics, Text } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { gridToScreen, screenToGrid, HALF_W, HALF_H, isBuildingType, buildingName, buildingMaxHealth, buildingHousing, buildingFood, buildingWater, buildingStorage, buildingCap, buildingCost, buildingCompletionParts, tierCompletionParts, completionPartsThroughTier, maxTier, tierDef, ITEMS, itemIconPath, RUBBLE_DROP_SETS, rollDropSet, generateSkyline, levelForXp, LEVEL_UP_GOLD } from '@wn/shared';
import type { BuildCost, BuildingType, TierDef } from '@wn/shared';
import { buildGroundLayer, fogTint } from './GroundLayer';
import type { FogLens } from './GroundLayer';
import { clampCam, wheelZoom } from './IsoCamera';
import { buildObjectLayer, spriteN, isRubble, OBJ_LABEL } from './ObjectLayer';
import type { WorldObject, BuildingWork } from './ObjectLayer';
import type { BattleBase, BattleBuilding, BattleResult } from './BattleStage';
import { loadCharacterSheet } from './CharacterSheet';
import { FxSystem } from './fx/Particles';
import { SpoilsFx } from './fx/Spoils';
import { Survivors } from './Survivors';
import type { Worker } from './Survivors';
import { CAMPAIGN, ADVISORS, WELL_CELL, TOWNHALL_ROOM } from './quests';
import type { Step, Reward, ArrowTarget, Trigger, ChapterDef, QuestDef } from './quests';

/** Currencies/resources a player holds. Gold is premium; the rest are capped by storage. */
export interface Resources {
  gold: number;
  biological: number;
  mineral: number;
  mechanical: number;
}
const FRESH_RESOURCES: Resources = { gold: 40, biological: 0, mineral: 0, mechanical: 0 };

/** A quest's state in the journal (linear: everything before the active quest is done). */
export type JournalStatus = 'done' | 'active' | 'locked';
export interface JournalQuest {
  title: string;
  description: string;
  reward: Reward;
  status: JournalStatus;
}
/** What the app needs to render the tracker, advisor dialog, and quest journal. */
export interface QuestView {
  chapterTitle: string | null;
  objective: { text: string; reward: Reward } | null; // the active quest's tracker line
  dialog: { name: string; portrait: string | null; video: string | null; lift: number; text: string } | null; // an advisor `dialog` step
  journal: { chapterTitle: string; percent: number; activeIndex: number; quests: JournalQuest[] } | null;
  buildHint: BuildingType | null; // active objective is "build X" → UI guides the player to that building
  // which guide arrow to show: 'menu' (walk Build→tab→card), 'collect' (point at the finished job's ✓), or null
  buildPhase: 'menu' | 'collect' | null;
  battle: boolean; // current step is a 'battle' — the defensive raid should be open (App drives BattleScreen)
  /** Current step is 'attackBattle' — the tutorial raid on Axle's camp (the in-battle guidance is
   *  the BattleTutorial director's job; the town just waits for the win). */
  attack: boolean;
  /** DOM guide-arrow selector from a `uiArrow` step (data-guide hooks), or null. */
  uiArrow: string | null;
  /** Which camp kind the active attackBattle step targets (gates the tutorial + completion). */
  attackSite: 'axle' | 'staging' | null;
  /** A chapter just completed — the CHAPTER COMPLETE screen's payload. */
  chapterEnd: { id: string; title: string; subtitle: string; reward: Reward } | null;
  /** XP crossed a level threshold — the LEVEL UP screen's payload: the new badge level
   *  plus the gold CONTINUE will pay (5g × levels crossed), or null. */
  levelUp: { level: number; gold: number } | null;
}
import { buildRoadLayerMasked } from './RoadLayer';
import { CoinBurst } from './CoinBurst';
import { buildDecalLayer } from './DecalLayer';
import { buildGrimeLayer } from './GrimeLayer';
import type { Decal } from './DecalLayer';
import { scatterRubble, scavengeCost, scavengeYield } from './rubble';

const GRID_COLS = 24;
const GRID_ROWS = 24;
// Fog-of-war border: render this many cells of dirt beyond the play grid (fills the screen-rectangle
// corners the iso diamond leaves blank), fading to dark over FOG_BAND cells. FOG_REVEAL = how many
// fog cells the camera may pan past the play edge before it's clamped (so blank never shows).
const FOG_MARGIN = 12; // matches CITY_MARGIN: dirt ends where the dead city's floor ends
const FOG_INSET = 1; // fog reaches this many cells *into* the play grid (that row stays playable)
const FOG_BAND = 3; // cells over which the fog fades from lit → dark (1 inset row + 2 cells outside)
// (camera pan headroom + zoom bounds now live in IsoCamera.ts — THE CAMERA RULESET, all screens)
// FOG = WATER (owner, 2026-07-03; isometric-rendering.md §Fog): every WORKING water source casts a
// fog lens of its water radius + FOG_WATER_BONUS — the oasis at T1 lights 7+2 = 9 cells, an aux well
// 6+2 = 8 — and the lit world is the UNION of the lenses, so pushing wells outward spreads the light
// with the water network (that's the road to tier 8+, not the Town Hall). Before any water flows
// (ruined T0 oasis) the camp huddles in the default FOG_T0_REVEAL "campfire" lens.
const FOG_WATER_BONUS = 2;
const FOG_T0_REVEAL = 7;
// THE SKYLINE (rubble.md §Skyline): 2×2 ruined building shells crowd the band past this radius,
// walling the horizon in. Fixed seed — the tutorial map is identical for everyone, like the scatter.
const TOWN_SKYLINE_R = 10.5;
const TOWN_SKYLINE_DENSITY = 0.45; // per-anchor roll; the street rule thins the result, so roll high
// THE DEAD CITY — cosmetic high-rise blocks + a 100%-coverage debris floor filling the unbuildable
// fog surround past the play grid (owner, 2026-07-03: "leave no tile not covered"). Derived at
// render time (fixed seed, never saved); see cityDecor(). Matches FOG_MARGIN so dirt, floor and
// towers all end together — past them the dark page background reads as fog.
const CITY_MARGIN = 12;
const CITY_SEED = 0xc17f;
// the floor's debris identities (the cistern rubble-06 is a landmark — backdrop skips it)
const CITY_FLOOR_RUBBLE = ['rubble-01', 'rubble-02', 'rubble-03', 'rubble-04', 'rubble-05', 'rubble-07', 'rubble-08'];
const CITY_FLOOR_MACHINERY = ['machinery-01', 'machinery-02', 'machinery-03', 'machinery-04'];
/** Stateless 0..1 hash of a cell (+salt) — order-independent, so derived decor never reshuffles. */
const cellHash = (x: number, y: number, salt: number): number => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const WELL_CX = WELL_CELL.gx + 1.5, WELL_CY = WELL_CELL.gy + 1.5; // 4×4 well centre — the lens anchor
const STORAGE_KEY = 'wn:layout:v1';
/** SERVER SAVES (game-state.md §Server, born 2026-07-04 after the preview browser wiped its
 *  profile overnight and took the owner's town with it): localStorage is only a CACHE. Every
 *  save() stamps `savedAt` and debounce-pushes to the API; boot pulls the server copy and the
 *  NEWER of the two wins. On static hosting (no /api) both calls fail silently — cache-only,
 *  exactly the old behaviour. */
// saves are keyed on the authenticated user (session cookie) — see server/auth.ts (ADR-0004)
const SAVE_PUSH_DEBOUNCE_MS = 2_500;

export type Tool = 'select' | 'delete' | 'rubble' | 'dwelling' | 'farm' | 'well' | 'auxwell' | 'townhall' | 'tower' | 'radio' | 'mill' | 'mine' | 'forge' | 'storehouse' | 'martial' | 'road';
const FOOTPRINT: Record<Tool, number> = { select: 1, delete: 1, rubble: 1, dwelling: 2, farm: 2, well: 4, auxwell: 2, townhall: 4, tower: 2, radio: 2, mill: 2, mine: 2, forge: 2, storehouse: 2, martial: 4, road: 1 };
// tools that place a real sprite from the SPRITES registry
const SPRITE_TOOL: Partial<Record<Tool, string>> = { rubble: 'rubble', dwelling: 'dwelling', farm: 'farm', well: 'well', auxwell: 'auxwell', townhall: 'townhall', tower: 'tower', radio: 'radio', mill: 'mill', mine: 'mine', forge: 'forge', storehouse: 'storehouse', martial: 'martial' };
// The wrecked-car landmark cell — ~4 tiles screen-west of the well (well is 4×4 at WELL_CELL). 1 per map.
const CAR_CELL = { gx: WELL_CELL.gx - 5, gy: WELL_CELL.gy + 6 };
// The ruined-church landmark cell — triangulated to sit ~7 tiles from BOTH the well (≈7.07) and the
// car (≈7.28), on the north side. 1 per map.
const CHURCH_CELL = { gx: 3, gy: 9 };
// The crashed-airliner landmark cell — a 4×4 wreck out in the south-east, clear of the well plaza. 1 per map.
const PLANE_CELL = { gx: 17, gy: 17 };
// Rubble-free build plaza: clear cells within this radius (Euclidean, from the 4×4 well centre).
// 6.5 = 5 rows beyond the footprint on the cardinal axes; the diagonal landmarks fall just outside.
const WELL_CLEAR_R = 6.5;
// Water influence: you may only build INSIDE a well's range (cyan rings). The oasis well seeds the
// buildable plaza; aux wells extend it — drop one inside range to push outward.
const WATER_RANGE: Record<string, number> = { well: 7, auxwell: 6 };
const TOWER_RANGE = 6; // defense-tower fire radius (tiles) — its red ring shows when the tower is selected
// Hand-placed rubble that rings the oasis clearing (owner-marked via the admin Mark tool). These sit
// INSIDE the clear plaza — the random scatter skips them, so fillRubble drops them deterministically.
// They shape the plaza edge and leave the SW corner open for the Stone Tower + the road intersection.
const FORCE_RUBBLE: [number, number][] = [
  [14, 16], [12, 17], [11, 16], [9, 15], [10, 17], [7, 15], [8, 13], [6, 13], [7, 12], [6, 10], [7, 10], [7, 8], [8, 7],
  [15, 14], [16, 12], [17, 14], [12, 8], [10, 6], [11, 7], [17, 9], [15, 8], [13, 6], [14, 8], [9, 8], [16, 10], [17, 12], [16, 7],
];
// Authored ground-prop decals (128×64 transparent stamps), scattered for wasteland detail.
const DECAL_TYPES = Array.from({ length: 20 }, (_, i) => `decal-natural-${String(i + 1).padStart(2, '0')}`); // small grey-olive ground props (stones/cracks/branches/grass), chroma-cleaned
const STARTING_COLONISTS = 5; // founders — a permanent floor (you always have ≥5 to act)
const REPAIR_COLONISTS = 5; // colonists sent to repair the tier-0 well
const BUILD_COLONISTS = 1; // colonists sent to raise a new building (the build job's worker need)
// Fighter (military) unit types the game supports. Combat is future; this is the roster. ✨ OURS/recon.
export const FIGHTER_TYPES = ['scout'] as const;
export type FighterType = (typeof FIGHTER_TYPES)[number];
const WELL_REPAIR_SCOUTS = 10; // scouts that arrive when the OASIS well is first repaired (T1)
const BASE_DEFENSE = 10; // defense you start with; towers/walls add to it (scaling TBD)
const REPAIR_MS = 8_000; // wall-clock time to repair the tier-0 well (long enough to watch, a touch snappier)
const buildMs = (n: number): number => (1.5 + n * 1.2) * 1000; // build time scales with footprint
// Small Mill production (owner, 2026-07-03): +4 biological per 5:00 cycle; collect the ✓, it restarts.
/** Producer accrual (small mill: 7/50 at ~18 s/unit, 15:00 to full):
 *  continuous accrual into a buffer; HARVEST banks whatever's there; FULL = production stalls.
 *  Dedicated producers per resource (Mill = biological, Mine = mineral); the Mine mirrors the
 *  Mill's rate (no dedicated Mine tuning yet — retune later). */
const MILL_RATE_MS = 18_000;
const MILL_BUFFER = 50;
const PRODUCERS: Partial<Record<string, 'biological' | 'mineral' | 'mechanical'>> = {
  mill: 'biological',
  mine: 'mineral',
  forge: 'mechanical',
};
const FOCUS_ZOOM = 1.0; // camera zoom when we frame a building for a timed job
const LABELS: Record<string, string> = { rubble: 'Rubble', dwelling: 'Simple Dwelling', farm: 'Small Farm', well: 'Well of Hope', townhall: 'Town Hall', tower: 'Tower' };
const scatterLabel = (type: string): string => (type.startsWith('rubble-car') ? 'Wrecked Car' : type.startsWith('rubble-church') ? 'Church Ruin' : type.startsWith('rubble-plane') ? 'Plane Wreck' : type.startsWith('machinery') ? 'Machinery' : type.startsWith('building-highrise') ? 'Ruined High-Rise' : type.startsWith('building-rubble') ? 'Ruined Building' : 'Rubble');

/** A raid site on the region map — persisted world state. `i,j` = hex offsets from home; `seed`
 *  keys the camp artifact (server world_bases / local generator — same function either way). */
export interface RaidSiteInfo {
  id: number;
  kind: 'axle' | 'staging';
  name: string;
  i: number;
  j: number;
  seed: number;
  destroyed: boolean;
  /** Epoch ms when this (respawned) camp finishes rebuilding and becomes raidable. Absent = already
   *  standing. Until then the site is hidden — the wasteland looks empty where raiders will return. */
  risesAt?: number;
}
/** How long the raiders take to rebuild after a camp is razed (✨ combat.md §13) — the replacement
 *  camp rises this long after the kill. Wall-clock, like every job timer. */
const RAIDER_REBUILD_MS = 30 * 60_000;
/** Respawn name pools per camp kind (rotating by site id) — a fresh camp must READ as fresh. */
const SITE_NAMES: Record<RaidSiteInfo['kind'], readonly string[]> = {
  axle: ['Raider Warcamp', "Rustfang's Camp", 'Scorpion Nest', "Vulture's Roost", 'Redline Compound'],
  staging: ['Raider Staging', 'Raider Outpost', 'Scrap Barricade', 'Fuel Cache Camp', 'Roadside Ambush'],
};

/** What the UI shows for the selected thing. */
export interface SelectedInfo {
  kind: 'object' | 'road';
  label: string;
  gx: number;
  gy: number;
  n: number;
  tier?: number;
  health?: number;
  maxHealth?: number;
  canUpgrade?: boolean;
  /** What the UPGRADE button leads to: the next tier's name + its cost with current holdings
   *  (so the panel can show the price and paint short resources red) + any unmet building gates. */
  upgrade?: { name: string; cost: { icon: string; need: number; have: number }[]; needs: string[] };
  /** A producer's live buffer (mill/mine): banked output, its cap, ms until FULL, and the produced
   *  resource's icon — drives the HARVEST panel (continuous accrual, harvest anytime). */
  harvest?: { amount: number; cap: number; msToFull: number; icon: string };
  /** Can this be recycled/removed? False for the unique OASIS well (button shows but is disabled). */
  recyclable?: boolean;
  /** Population caps this building contributes at its tier (shown as +N in the panel). */
  housing?: number;
  food?: number;
  water?: number;
  /** Screen px of the footprint centre — the panel anchors above this. */
  x?: number;
  y?: number;
}

/** The scavenge windowlet for a selected rubble piece: where to anchor it (screen px) + its cost.
 * `endsAt` is set once a scavenge job is running (popup shows a countdown instead of the button). */
export interface ScavengeView {
  x: number;
  y: number;
  label: string;
  colonists: number;
  seconds: number;
  endsAt: number | null;
  /** A scavenge job is running on this pile (crew dispatched) — even during the walk-over before the
   *  clock starts (`endsAt` still null). Drives the CANCEL button (owner, 2026-07-04). */
  scavenging: boolean;
  /** Salvage payout shown on the popup (resources granted on completion). */
  yield: { biological: number; mineral: number; mechanical: number };
  /** The named parts THIS pile will yield (its frozen drop set — salvage.md §2 scouting). */
  parts: { id: string; name: string; icon: string | null; qty: number }[];
  /** False when there's no storage yet (Tier-0 well) — salvage can't be stored, so scavenging is blocked. */
  canStore: boolean;
  /** False when the piece lies outside every well's water range — crews only work inside the water
   *  lines (owner, 2026-07-03), so reclaiming the far field means pushing wells outward first. */
  inWaterRange: boolean;
}

/** A blocking warning modal (engine-general): NEED MORE COLONISTS (required/have) and NOT ENOUGH
 * RESOURCES (per-resource `rows`). Rendered with our window frame + OK button. */
export interface WarnView {
  title: string;
  message: string;
  required?: number; // colonists the action needs (single worker-icon row)
  have?: number; // colonists free right now
  /** Per-resource have/need rows (icon = resource icon) — the multi-resource form. */
  rows?: { icon: string; have: number; need: number }[];
  tip: string;
}

/** A one-shot "resources gained" cue (BG-style floating text): icons + amounts rising over a source. */
export interface GainView {
  x: number; // screen px to spawn over (the source's footprint centre)
  y: number;
  gold: number;
  biological: number;
  mineral: number;
  mechanical: number;
}

/** A job whose timer has elapsed and is waiting for the player to click COLLECT over its scaffold —
 *  plus 'harvest': a producer whose buffer hit FULL (production stalled; the ✓ harvests it). */
export interface ReadyView {
  gx: number; // the scaffold's cell — the collect target
  gy: number;
  x: number; // screen px to anchor the collect button
  y: number;
  kind: BuildingWork['kind'] | 'harvest';
  type: string; // the object's type (e.g. 'tower') — lets the tutorial arrow find this job's collect tag
  label: string;
}

/** The "you need these items to complete your building" panel — emitted when the player
 * clicks the blue ✓ of a build job whose catalog entry carries a `completionParts` bill (e.g. the
 * Auxiliary Well: 1× Car Battery). FINISH → confirmCompletion(gx,gy); closing keeps the job READY.
 * Have-counts are NOT baked in — the panel joins the bill against live `stats.parts`, so scavenging
 * with the panel open updates it. */
export interface CompletionView {
  gx: number; // the gated job's cell — the confirmCompletion target
  gy: number;
  name: string; // building display name ("Water Reserves")
  parts: { id: string; name: string; icon: string; need: number }[]; // the bill
}

/** The live worker handles for a building's timed job. Timing itself (start/end/need) lives on
 * `obj.work` so it survives reloads and is authoritative — the bar reads wall-clock, not frames. */
interface Job {
  obj: WorldObject & { kind: 'sprite' };
  workers: Worker[];
}

/**
 * Owns the Pixi app + world camera, ground/object/highlight layers, and the interaction:
 * hover-highlight the cell under the cursor (green=valid, red=blocked) and click-to-place the
 * current tool, with footprint occupancy + bounds validation. Drag pans; wheel zooms.
 */
export class IsoStage {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly decalLayer = new Container();
  private readonly grimeLayer = new Container(); // dust/grime stains under rubble (GrimeLayer.ts)
  private grimeTex: Texture | null = null;
  private roadLayer = new Container();
  private readonly objectLayer = new Container(); // the ONE depth-sorted scene: objects + colonists
  private readonly coinLayer = new Container(); // screen-space "loot" coins (above the world); see CoinBurst
  private coins!: CoinBurst;
  private readonly fxSys = new FxSystem(); // render-only particles (dust puffs under the spoils)
  private readonly spoils = new SpoilsFx(this.fxSys); // iso field loot + "+N" floaters (shared with BattleStage)
  private readonly partTex: Record<string, Texture> = {}; // item icons for the field spoils
  private readonly resTex: Record<string, Texture> = {};  // bio/mineral/mech icons for spoils + floaters
  private readonly healthbars = new Graphics(); // health bars over damaged buildings
  private readonly jobbars = new Graphics(); // construction progress bars
  private readonly arrowG = new Graphics(); // bouncing guide arrow (tutorial)
  private arrowCell: { gx: number; gy: number; n: number } | null = null;
  private arrowT = 0; // bob phase
  private readonly roomArrowLayer = new Container(); // one blue arrow over each still-blocked cell of a 'roomCleared' quest
  private roomArrowT = 0; // bob phase for the room arrows
  private readonly jobs: Job[] = [];
  private camTween: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; dur: number } | null = null;
  /** Colonists currently reserved across all running jobs (derived from each job's `obj.work`). */
  private reservedColonists(): number {
    return this.jobs.reduce((sum, j) => sum + (j.obj.work?.need ?? 0), 0);
  }
  /** Idle colonists available to start a new job (total − fighters − already reserved by running jobs). */
  private idleColonists(): number {
    return Math.max(0, this.colonistsCount - this.totalFighters() - this.reservedColonists());
  }
  /** Engine-general worker gate: true if at least `need` colonists are free; otherwise pop the
   * NEED MORE COLONISTS warning and return false. Every worker-consuming action funnels through this. */
  private requireIdle(need: number): boolean {
    const have = this.idleColonists();
    if (have >= need) return true;
    this.onWarn?.({
      title: 'NEED MORE COLONISTS',
      message: "You don't have enough free colonists to do this action.",
      required: need,
      have,
      tip: 'Build more food, water, or shelter to increase your pool of available workers.',
    });
    return false;
  }
  private readonly highlight = new Graphics();
  private readonly selection = new Graphics(); // persistent outline of the selected thing
  private readonly waterRanges = new Graphics(); // cyan well-influence rings (build mode / well selected)
  private survivors!: Survivors;

  /** Set by the app to receive selection changes (for the info panel). */
  onSelect: ((info: SelectedInfo | null) => void) | null = null;
  /** Set by the app to mirror the active tool in the UI — fired whenever the engine changes it
   * (e.g. it auto-returns to 'select' after a building is placed, or on recycle/info-close). */
  onTool: ((tool: Tool) => void) | null = null;
  /** Set by the app to receive the scavenge windowlet view (a rubble piece is selected), or null. */
  onScavenge: ((view: ScavengeView | null) => void) | null = null;
  /** Set by the app to receive the list of jobs ready to COLLECT (timer elapsed, awaiting the click). */
  onReadyJobs: ((views: ReadyView[]) => void) | null = null;
  /** Set by the app to receive the parts-bill completion panel (a gated build's ✓ was clicked), or
   * null when the engine closes it (FINISH succeeded / the job vanished). */
  onCompletion: ((view: CompletionView | null) => void) | null = null;
  /** Set by the app to receive a one-shot "resources gained" cue (floating +N text over a source). */
  onGain: ((gain: GainView) => void) | null = null;
  /** Set by the app to receive a blocking warning modal (e.g. not enough free colonists), or null. */
  onWarn: ((view: WarnView | null) => void) | null = null;
  /** Admin "Mark" tool — null = off; an array (possibly empty) = on, listing the marked cells. */
  onMarks: ((marks: { gx: number; gy: number }[] | null) => void) | null = null;
  private readonly markLayer = new Container(); // cell-coord labels + marked-cell highlights (admin)
  private readonly markHighlights = new Graphics();
  private markMode = false;
  private marks: { gx: number; gy: number }[] = [];
  private readySig = ''; // signature of the current ready set, to avoid re-emitting every frame
  /** Set by the app to receive settlement stats (HUD). */
  onStats: ((stats: { colonists: number; idle: number; fighters: number; defense: number; xp: number; reputation: number; cap: number; housing: number; food: number; water: number; parts: Record<string, number>; needed: string[] } & Resources) => void) | null = null;
  /** Dynamic storage cap (per resource type) = Σ storage over built buildings. */
  private storageCap(): number {
    let cap = 0;
    for (const o of this.objects) {
      if (o.kind === 'sprite' && o.built !== false && isBuildingType(o.type) && (o.tier ?? 1) >= 1) cap += buildingStorage(o.type, o.tier ?? 1);
    }
    return cap;
  }
  private colonistsCount = STARTING_COLONISTS; // total population = min(housing, food, water) cap, floor 5
  private fighters: Partial<Record<FighterType, number>> = {}; // the base's army (type → count)
  /** Total trained fighters across all types (they're drawn from the population, not extra workers). */
  private totalFighters(): number {
    return Object.values(this.fighters).reduce((s, n) => s + (n ?? 0), 0);
  }
  private resources: Resources = { ...FRESH_RESOURCES };
  /** This save's WORLD SEED — rolled ONCE when the save is created, then frozen forever. Seeds every
   * "random but set in stone" generation roll (raider-base drop sets today; the Postgres backend
   * inherits it as the server-side world seed later). Never re-rolled: no casino (salvage.md §2). */
  worldSeed: number = IsoStage.rollWorldSeed();
  private static rollWorldSeed(): number {
    return (Math.random() * 0x100000000) >>> 0; // the ONE legitimate Math.random: sampling the seed itself
  }
  /** Named salvage parts (rope, sheet metal, …) — the parts inventory (docs/MECHANICS/salvage.md). */
  private parts: Record<string, number> = {};
  /** Item ids the player marked as NEEDED (inventory toggle) — pre-fills the victory-screen loot pick. */
  private neededParts: string[] = [];
  /** Toggle an item's NEEDED mark (inventory panel). */
  toggleNeededPart(id: string): void {
    this.neededParts = this.neededParts.includes(id) ? this.neededParts.filter((x) => x !== id) : [...this.neededParts, id];
    this.save();
    this.emitStats();
  }
  /** Push current stats to the HUD — call once after `onStats` is wired (init runs before that). */
  emitStats(): void {
    const caps = this.popCaps();
    const idle = this.idleColonists();
    this.onStats?.({ colonists: this.colonistsCount, idle, fighters: this.totalFighters(), defense: BASE_DEFENSE, xp: this.xp, reputation: this.reputation, cap: this.storageCap(), housing: caps.housing, food: caps.food, water: caps.water, parts: { ...this.parts }, needed: [...this.neededParts], ...this.resources });
  }

  /** Set by the app to receive the quest view (tracker + advisor dialog + journal). */
  onQuest: ((view: QuestView) => void) | null = null;
  private chapterIndex = 0;
  private questIndex = 0; // quest within the chapter
  private stepIndex = 0; // step within the quest
  private scavengedCount = 0; // rubble piles cleared (drives the 'scavenged' quest trigger)
  /** Reputation points banked from battles (± result.rep, floored at 0) — the top-left HUD scoreboard. */
  private reputation = 0;
  /** The region map's raid sites — persisted WORLD state (v1 client-side; the backend `sites` table
   *  inherits this shape). A razed camp is marked destroyed and a fresh-seeded one respawns nearby. */
  private sites: RaidSiteInfo[] = [];
  private xp = 0;
  /** The highest badge level the player has SEEN (acknowledged on the level-up screen). Persisted,
   *  so a level crossed while the popup was missed re-raises on the next boot. */
  private levelSeen = 0;

  private chapter(): ChapterDef | undefined {
    return CAMPAIGN[this.chapterIndex];
  }
  private quest(): QuestDef | undefined {
    return this.chapter()?.quests[this.questIndex];
  }
  private steps(): Step[] {
    return this.quest()?.steps ?? [];
  }

  /** Walk the current quest's steps: do instant steps; at the end, reward + advance to the next quest. */
  private runScript(): void {
    let guard = 0;
    while (this.chapter() && guard++ < 2000) {
      const q = this.quest();
      if (!q) {
        // chapter finished → its END screen (grant the chapter reward ONCE — a gold faucet,
        // with level-ups + real money) → next chapter
        const done = this.chapter();
        if (done?.end) {
          this.grantReward(done.end.reward);
          this.pendingChapterEnd = { id: done.id, title: done.end.title, subtitle: done.end.subtitle, reward: done.end.reward };
        }
        this.chapterIndex++;
        this.questIndex = 0;
        this.stepIndex = 0;
        continue;
      }
      if (this.stepIndex >= q.steps.length) {
        // quest complete → grant reward, advance
        this.grantReward(q.reward);
        this.questIndex++;
        this.stepIndex = 0;
        continue;
      }
      const step = q.steps[this.stepIndex]!;
      if (step.kind === 'place') {
        this.placeScripted(step);
        this.stepIndex++;
        continue;
      }
      if (step.kind === 'roads') {
        this.placeRoadRing(step.around);
        this.stepIndex++;
        continue;
      }
      if (step.kind === 'arrow' || step.kind === 'hideArrow') {
        this.stepIndex++;
        continue;
      } // arrow visibility is derived in refreshArrow()
      if (step.kind === 'uiArrow' || step.kind === 'hideUiArrow') {
        this.stepIndex++;
        continue;
      } // visibility derived in emitQuest (reload-safe, like refreshArrow)
      break; // 'dialog' waits for OK; 'await' waits for a trigger; 'battle'/'attackBattle' wait for the raid
    }
    this.refreshArrow();
    this.save();
    this.emitStats();
    this.emitQuest();
  }

  /** Push the current quest view — call once after `onQuest` is wired (init runs before that). */
  emitQuest(): void {
    const ch = this.chapter();
    const q = this.quest();
    const step = q?.steps[this.stepIndex];
    const dialog = step?.kind === 'dialog' ? { ...ADVISORS[step.advisor], text: step.text } : null;
    const objective = q ? { text: step?.kind === 'await' || step?.kind === 'attackBattle' ? step.objective : q.title, reward: q.reward } : null;
    // While the active objective is "build X", the UI guides the player. Phases:
    //  - 'menu':    not placed yet & not in placement mode → walk Build tab → store tab → card.
    //  - null:      in placement mode (tool is the building) → the ghost follows the cursor, no arrow.
    //  - 'collect': placed & under construction → point at the job's ✓ (shown once it's ready), then it
    //               clears when the build completes (the 'built' trigger fires and buildHint goes null).
    const buildHint = step?.kind === 'await' && step.trigger.until === 'built' ? step.trigger.type : null;
    let buildPhase: QuestView['buildPhase'] = null;
    if (buildHint) {
      const placed = this.objects.some((o) => o.kind === 'sprite' && o.type === buildHint && o.built === false);
      buildPhase = placed ? 'collect' : this.tool === buildHint ? null : 'menu';
    }
    // the DOM guide arrow: the last uiArrow/hideUiArrow step already WALKED in this quest wins
    // (derived, not stored — reload lands on the same answer)
    let uiArrow: string | null = null;
    if (q) {
      for (let i = 0; i < this.stepIndex && i < q.steps.length; i++) {
        const s = q.steps[i]!;
        if (s.kind === 'uiArrow') uiArrow = s.selector;
        else if (s.kind === 'hideUiArrow') uiArrow = null;
      }
    }
    // XP crossed a level since the badge was last acknowledged → raise the LEVEL UP screen.
    // Derived at view-build so EVERY xp faucet is covered; reload-safe (levelSeen persists).
    const lvl = levelForXp(this.xp);
    if (lvl > this.levelSeen) this.pendingLevelUp = lvl;
    this.onQuest?.({
      chapterTitle: ch?.title ?? null, objective, dialog, journal: this.journal(), buildHint, buildPhase,
      battle: step?.kind === 'battle',
      attack: step?.kind === 'attackBattle',
      attackSite: step?.kind === 'attackBattle' ? step.site ?? null : null,
      uiArrow,
      chapterEnd: this.pendingChapterEnd,
      levelUp: this.pendingLevelUp === null ? null : { level: this.pendingLevelUp, gold: LEVEL_UP_GOLD * (this.pendingLevelUp - this.levelSeen) },
    });
  }
  private pendingChapterEnd: QuestView['chapterEnd'] = null;
  private pendingLevelUp: number | null = null;

  /** CONTINUE on the chapter-complete screen. */
  acknowledgeChapterEnd(): void {
    this.pendingChapterEnd = null;
    this.emitQuest();
  }

  /** CONTINUE on the level-up screen — bank the badge (never re-raises) and pay the level-up
   *  gold: 5g per level crossed (owner 2026-07-04 — gold's third canonical faucet,
   *  progression.md). Paying and banking are atomic here, so the gold grants exactly once even
   *  if the popup was missed and re-raised across reloads. */
  acknowledgeLevelUp(): void {
    if (this.pendingLevelUp !== null && this.pendingLevelUp > this.levelSeen) {
      this.resources.gold += LEVEL_UP_GOLD * (this.pendingLevelUp - this.levelSeen); // premium — no storage cap
      this.levelSeen = this.pendingLevelUp;
    }
    this.pendingLevelUp = null;
    this.save();
    this.emitStats();
    this.emitQuest();
  }

  /** The tutorial RAID resolved (CombatShell, on close). A WIN advances past the 'attackBattle'
   *  step; a loss/bail leaves the quest waiting — attack again. Spoils are NOT banked here (the
   *  raid's own close path already credited them). */
  finishAttackStep(result?: BattleResult, siteKind?: 'axle' | 'staging'): void {
    const step = this.steps()[this.stepIndex];
    if (step?.kind !== 'attackBattle') return;
    if (!result?.win) return;
    if (step.site && siteKind && step.site !== siteKind) return; // won, but not the quest's camp
    this.stepIndex++;
    this.runScript();
  }

  /** The defensive raid finished → advance past the 'battle' step to the next quest, and bank its salvage
   *  ONCE. The battle is a past event you can re-watch anytime via the replay driver; the reward is tied to
   *  this step completing (which only happens the first time), so re-watching later finds the quest already
   *  past the 'battle' step and pays nothing. Called by App when the player leaves the battle screen. */
  finishBattleStep(result?: BattleResult): void {
    if (this.steps()[this.stepIndex]?.kind !== 'battle') return; // already past → a re-watch, no reward
    if (result) this.creditBattleSpoils(result);
    this.stepIndex++;
    this.runScript();
  }

  /** Bank a battle's salvage + XP + named parts into the town (call once per battle). Used by the
   *  defend flow (finishBattleStep — everything is collected automatically; the replay is view-only)
   *  and by offensive raids on resolve (the sim already capped named parts at ONE per survivor).
   *  The result's `water` has no town store (water is a well stat), so it's dropped. */
  /** A site that exists in the world RIGHT NOW: not razed, and past its rebuild timer. */
  private siteStands(s: RaidSiteInfo): boolean {
    return !s.destroyed && (s.risesAt === undefined || s.risesAt <= Date.now());
  }
  /** The raidable sites (attack targets). Rebuilding camps don't exist yet. */
  getSites(): RaidSiteInfo[] {
    return this.sites.filter((s) => this.siteStands(s));
  }

  siteById(id: number): RaidSiteInfo | undefined {
    return this.sites.find((s) => s.id === id);
  }

  /** The starting world: Axle's warcamp + a staging post, seeded by THIS save's world seed (so
   *  pre-sites saves migrate onto exactly the camps they've already been raiding). */
  private defaultSites(): RaidSiteInfo[] {
    // hexes chosen to land INSIDE the region map's initial viewport (±~350×320 px of home;
    // ijToPx: x = 166·(i − j/2), y = −144·j) — camps must be visible without panning
    return [
      { id: 0, kind: 'axle', name: "Axle's Raiders", i: 2, j: 1, seed: this.worldSeed, destroyed: false },   // (249, −144) up-right
      { id: 1, kind: 'staging', name: 'Raider Staging', i: -2, j: -1, seed: this.worldSeed, destroyed: false }, // (−249, 144) down-left
    ];
  }

  /** A razed camp leaves the map and the wasteland refills (owner, 2026-07-03): a NEW camp of the
   *  same kind rises at the closest free tile to the ruins, with a FRESH seed → a different base. */
  private destroySite(id: number): void {
    const dead = this.sites.find((s) => s.id === id && !s.destroyed);
    if (!dead) return;
    dead.destroyed = true;
    const taken = new Set(this.sites.filter((s) => !s.destroyed).map((s) => `${s.i},${s.j}`));
    const hexDist = (ai: number, aj: number, bi: number, bj: number): number =>
      (Math.abs(ai - bi) + Math.abs(aj - bj) + Math.abs(ai + aj - bi - bj)) / 2;
    let best: { i: number; j: number } | null = null;
    let bestD = Infinity;
    for (let i = -4; i <= 4; i++) {
      for (let j = -4; j <= 4; j++) {
        if ((i === 0 && j === 0) || (i === dead.i && j === dead.j) || taken.has(`${i},${j}`)) continue;
        if (hexDist(i, j, 0, 0) < 2) continue; // never on the home ring
        const d = hexDist(i, j, dead.i, dead.j);
        if (d < bestD) { bestD = d; best = { i, j }; }
      }
    }
    if (best) {
      const nextId = Math.max(...this.sites.map((s) => s.id)) + 1;
      // a FRESH name from the kind's pool (rotating by id) — a respawn one hex over with the same
      // name read as "the base never disappeared" (owner, 2026-07-03)
      const pool = SITE_NAMES[dead.kind];
      this.sites.push({
        id: nextId, kind: dead.kind,
        name: pool[nextId % pool.length]!,
        i: best.i, j: best.j,
        seed: (this.worldSeed ^ Math.imul(nextId, 2654435761)) >>> 0, // fresh world-derived seed — a different camp
        destroyed: false,
        risesAt: Date.now() + RAIDER_REBUILD_MS, // the raiders take time to rebuild (owner, 2026-07-03)
      });
    }
    this.save();
  }

  /** Region-map view of the world sites: every standing camp + the most recent razed ones as RUIN
   *  markers (proof of the kill — capped so old ruins don't litter the chart forever). A camp still
   *  rebuilding is invisible — it rises where (and when) the raiders finish. */
  getMapSites(): RaidSiteInfo[] {
    const ruins = this.sites.filter((s) => s.destroyed).slice(-3);
    return [...this.sites.filter((s) => this.siteStands(s)), ...ruins];
  }

  creditBattleSpoils(result: BattleResult, siteId?: number): void {
    const r = result.resources;
    this.resources.biological = this.bankRes(this.resources.biological, r.bio);
    this.resources.mechanical = this.bankRes(this.resources.mechanical, r.mech);
    this.resources.gold += r.gold; // premium — no storage cap
    this.xp += result.xp;
    this.reputation = Math.max(0, this.reputation + result.rep); // ± the battle's rep, floored at 0
    if (result.cleared && siteId !== undefined) this.destroySite(siteId); // razed → off the map, a new camp rises
    for (const [id, qty] of Object.entries(result.lootItems ?? {})) this.parts[id] = (this.parts[id] ?? 0) + qty;
    this.save();
    this.emitStats();
    this.emitQuest(); // battle XP can cross a level — the LEVEL UP screen is derived there
  }

  /** Journal view of the current chapter: each quest's status (done / active / locked). */
  private journal(): QuestView['journal'] {
    const ch = this.chapter();
    if (!ch) return null;
    const quests: JournalQuest[] = ch.quests.map((q, i) => ({
      title: q.title,
      description: q.description,
      reward: q.reward,
      status: i < this.questIndex ? 'done' : i === this.questIndex ? 'active' : 'locked',
    }));
    return { chapterTitle: ch.title, percent: Math.round((this.questIndex / ch.quests.length) * 100), activeIndex: this.questIndex, quests };
  }

  /** OK on the advisor dialog → advance past it. */
  acknowledgeQuestDialog(): void {
    if (this.steps()[this.stepIndex]?.kind !== 'dialog') return;
    this.stepIndex++;
    this.runScript();
  }

  /** A game event happened — complete the current `await` if its trigger fired, then advance. */
  private checkScript(): void {
    const step = this.steps()[this.stepIndex];
    if (step?.kind !== 'await' || !this.triggerMet(step.trigger)) return;
    this.stepIndex++;
    this.runScript();
  }

  private triggerMet(t: Trigger): boolean {
    if (t.until === 'wellRepaired') {
      return this.objects.some((b) => b.kind === 'sprite' && b.type === 'well' && (b.tier ?? 0) >= 1);
    }
    if (t.until === 'roomCleared') {
      return t.cells.every(([gx, gy]) => !this.occupied.has(this.key(gx, gy)) && !this.roads.has(this.key(gx, gy)));
    }
    return this.objects.some((b) => b.kind === 'sprite' && b.built !== false && b.type === t.type);
  }

  private placeScripted(step: Extract<Step, { kind: 'place' }>): void {
    if (this.objects.some((o) => o.kind === 'sprite' && o.type === step.type)) return; // idempotent
    const obj: WorldObject = {
      kind: 'sprite',
      type: step.type,
      gx: step.gx,
      gy: step.gy,
      tier: step.tier,
      ...(isBuildingType(step.type) ? { health: buildingMaxHealth(step.type, step.tier) } : {}),
    };
    this.objects.push(obj);
    this.occupy(obj);
    this.rebuildObjects();
    this.drawHealthBars();
  }

  /** Lay a 1-cell cobblestone ring around a building's footprint (in-bounds, non-overlapping). */
  private placeRoadRing(around: BuildingType): void {
    const b = this.objects.find((o) => o.kind === 'sprite' && o.type === around);
    if (!b || b.kind !== 'sprite') return;
    const n = spriteN(b.type, b.tier);
    let added = false;
    for (let gx = b.gx - 1; gx <= b.gx + n; gx++) {
      for (let gy = b.gy - 1; gy <= b.gy + n; gy++) {
        const onBorder = gx === b.gx - 1 || gx === b.gx + n || gy === b.gy - 1 || gy === b.gy + n;
        if (!onBorder) continue; // skip the footprint interior — ring only
        const k = this.key(gx, gy);
        if (!this.inBounds(gx, gy) || this.occupied.has(k) || this.roads.has(k)) continue;
        this.roads.add(k);
        added = true;
      }
    }
    if (added) this.rebuildRoads();
  }

  /** The named parts a rubble pile will yield — each IDENTITY has its own list of provider sets
   * (salvage.md §2) and a pile carries exactly ONE, picked deterministically from its cell:
   * random-looking across the field, identical on every load. The SINGLE roll — shown on the
   * scavenge popup (scouting) and credited by grantSalvage, so the promise can't drift. */
  private static rubbleParts(o: { type: string; gx: number; gy: number }): Readonly<Record<string, number>> {
    const sets = RUBBLE_DROP_SETS[o.type] ?? RUBBLE_DROP_SETS['default']!;
    const seed = (Math.imul(o.gx, 374761393) + Math.imul(o.gy, 668265263)) >>> 0;
    return rollDropSet(sets, seed);
  }

  /** EVERY resource add goes through this (owner, 2026-07-03: "124/100 makes no sense"): never
   *  grows a store past capacity — the overflow is lost. If a store already sits ABOVE cap (from a
   *  pre-clamp save, or a recycled storage building shrinking the cap), it isn't cut — it just
   *  can't grow, and the HUD shows it red until it's spent down. Gold/XP are uncapped. */
  private bankRes(have: number, add: number): number {
    return Math.min(Math.max(have, this.storageCap()), have + Math.max(0, add));
  }

  private grantReward(r: Reward): void {
    this.xp += r.xp ?? 0;
    this.resources.gold += r.gold ?? 0; // premium — no storage cap
    this.resources.biological = this.bankRes(this.resources.biological, r.biological ?? 0);
    this.resources.mineral = this.bankRes(this.resources.mineral, r.mineral ?? 0);
    this.resources.mechanical = this.bankRes(this.resources.mechanical, r.mechanical ?? 0);
  }

  /** Grant a scavenged piece's salvage payout (RNG, seeded by its cell), clamped to storage capacity.
   * Emits a floating "+N" gain cue over the scaffold for the actual amounts banked (after the clamp). */
  private grantSalvage(o: WorldObject & { kind: 'sprite' }): void {
    const y = scavengeYield(o.type, o.gx, o.gy);
    const cap = this.storageCap();
    const bank = (have: number, add: number): number => Math.min(cap, have + add);
    const gBio = bank(this.resources.biological, y.biological) - this.resources.biological;
    const gMin = bank(this.resources.mineral, y.mineral) - this.resources.mineral;
    const gMech = bank(this.resources.mechanical, y.mechanical) - this.resources.mechanical;
    this.resources.biological += gBio;
    this.resources.mineral += gMin;
    this.resources.mechanical += gMech;
    // named parts: the pile's ONE deterministic set (rubbleParts — the same roll the popup showed)
    const found = IsoStage.rubbleParts(o);
    for (const [id, qty] of Object.entries(found)) this.parts[id] = (this.parts[id] ?? 0) + qty;
    this.presentSpoils(o, { biological: gBio, mineral: gMin, mechanical: gMech }, found);
  }

  /** Shared cleared-tile presentation (salvage.md §2): part + resource icons toss out onto the iso
   * field (lie ~5 s, hover-sweepable, then fade) and a "+N" floater shows the banked amounts —
   * used by rubble SALVAGE and building RECYCLE alike. */
  private presentSpoils(o: WorldObject & { kind: 'sprite' }, gains: { biological: number; mineral: number; mechanical: number }, parts: Readonly<Record<string, number>>, float: 'above' | 'below' = 'above'): void {
    const n = spriteN(o.type, o.tier);
    const cc = (n - 1) / 2;
    const cx = o.gx + cc, cy = o.gy + cc;
    const from = gridToScreen(cx, cy);
    let k = 0;
    const toss = (tex: Texture, scale: number) => {
      const ang = 0.7 + k * 2.4;
      const dist = n / 2 + 0.7 + (k % 3) * 0.45;
      const to = gridToScreen(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist);
      this.spoils.toss(tex, scale, from.x, from.y - n * 16, to.x, to.y, k);
      k++;
    };
    for (const [id, qty] of Object.entries(parts)) {
      for (let i = 0; i < qty; i++) {
        const tex = this.partTex[id];
        if (tex) toss(tex, 0.85); // bigger again + drop shadow (owner, 2026-07-04; was 0.68)
      }
    }
    const RES_TONE = { biological: 0xbfe6a8, mineral: 0x8ec5ec, mechanical: 0xe6a55c } as const; // the HUD's dedicated tones
    const rows = ([['biological', gains.biological], ['mineral', gains.mineral], ['mechanical', gains.mechanical]] as const).map(([res, amount]) => ({ res, amount }));
    // each resource type POPS from the ground (up, then falls to a side) and LANDS to lie on the
    // field like a part, with its amount centred on the icon (owner, 2026-07-07). 'below' lands a
    // touch further south (harvests, whose info panel sits over the footprint).
    const gy = from.y + (float === 'below' ? n * 20 : n * 8);
    let pk = 0;
    for (const r of rows) { const tex = this.resTex[r.res]; if (r.amount > 0 && tex) this.spoils.popGain(tex, RES_TONE[r.res], r.amount, from.x, gy, pk++); }
  }

  /** Derive the guide-arrow target from the current quest's steps (last 'arrow' not cancelled). */
  private refreshArrow(): void {
    const steps = this.steps();
    let target: ArrowTarget | null = null;
    for (let i = 0; i < this.stepIndex && i < steps.length; i++) {
      const s = steps[i]!;
      if (s.kind === 'arrow') target = s.target;
      else if (s.kind === 'hideArrow') target = null;
    }
    if (target) this.showArrow(target);
    else this.hideArrow();
  }
  private showArrow(target: ArrowTarget): void {
    let cell: { gx: number; gy: number } | null = null;
    let n = 1;
    if (target.at === 'cell') cell = { gx: target.gx, gy: target.gy };
    else {
      const b = this.objects.find((o) => o.kind === 'sprite' && o.type === target.type);
      if (b && b.kind === 'sprite') {
        n = spriteN(b.type, b.tier);
        cell = { gx: b.gx, gy: b.gy };
      }
    }
    if (!cell) {
      this.hideArrow();
      return;
    }
    const c = (n - 1) / 2;
    this.arrowCell = { gx: cell.gx + c, gy: cell.gy + c, n };
    this.arrowG.visible = true;
  }
  private hideArrow(): void {
    this.arrowCell = null;
    this.arrowG.visible = false;
  }
  private selected: { obj: WorldObject } | { road: string } | null = null;

  private cam = { x: 0, y: 0, zoom: 1 };
  /** Shared fog tint for a cell — the same darkening the ground uses, so objects/units in the fog match it. */
  private readonly fog = (gx: number, gy: number): number => fogTint(gx, gy, FOG_BAND, FOG_INSET, this.lenses);
  private drag: { sx: number; sy: number; cx: number; cy: number } | null = null;
  private moved = false;
  private hovered: { gx: number; gy: number } | null = null;

  private objects: WorldObject[] = [];
  private readonly occupied = new Set<string>();
  private readonly roads = new Set<string>();
  private tool: Tool = 'select';
  private spriteTex: Record<string, Texture> = {}; // keyed by SPRITES type
  // Iso road set (photoreal cobble), keyed by 4-bit neighbour mask: 11 explicit rotated tiles
  // (no mirror flips). See buildRoadLayerMasked.
  private roadTex!: Record<number, Texture>;
  private readonly roadTune = { scale: 0.264, ax: 0.5, ay: 0.5 }; // 485px iso tile → 128px cell
  private decalTex: Record<string, Texture> = {};
  private dirtTex?: Texture; // kept — syncFog re-bakes the ground when the fog lenses change
  private groundLayer?: Container;
  private lenses: FogLens[] = []; // the current fog lenses (one per working water source; see fogLenses)
  private fogSig = ''; // signature of the lens set the current ground layer was baked with

  private readonly onMove = (e: PointerEvent): void => {
    if (this.drag) {
      this.cam.x = this.drag.cx + (e.clientX - this.drag.sx);
      this.cam.y = this.drag.cy + (e.clientY - this.drag.sy);
      if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 4) this.moved = true;
      this.clampCamera();
      this.applyCamera();
    }
    this.hovered = this.cellAt(e.clientX, e.clientY);
    if (SPRITE_TOOL[this.tool] && WATER_RANGE[SPRITE_TOOL[this.tool]!] !== undefined) this.drawWaterRanges(); // well tool → preview ring follows the cursor
    this.coins.setPointer(e.clientX, e.clientY); // hovering a resting coin collects it early
    { // hover-to-sweep landed spoils (cosmetic declutter — salvage.md §2), world coords
      const rect = this.app.canvas.getBoundingClientRect();
      this.spoils.sweepAt((e.clientX - rect.left - this.cam.x) / this.cam.zoom, (e.clientY - rect.top - this.cam.y) / this.cam.zoom);
    }
    this.drawHighlight();
  };
  private readonly onUp = (): void => {
    if (this.drag && !this.moved) this.place();
    this.drag = null;
  };
  /** Escape returns to the plain select cursor (cancels a build tool, closes any info/scavenge popup). */
  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') this.deselect();
  };

  async init(host: HTMLDivElement): Promise<void> {
    await this.app.init({ background: '#14130f', resizeTo: host, antialias: false, roundPixels: true });
    host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.world);
    this.fxSys.init(this.app.renderer); // generate the particle textures (dust under the spoils)

    // spoils icons: every delivered part icon + the three town resources (for the scatter/floaters)
    const partIds = Object.keys(ITEMS).filter((id) => ITEMS[id]!.hasIcon);
    await Promise.all([
      ...partIds.map(async (id) => { this.partTex[id] = await Assets.load<Texture>(itemIconPath(id)); }),
      ...['biological', 'mineral', 'mechanical'].map(async (r) => { this.resTex[r] = await Assets.load<Texture>(`/sprites/icons/icon-resource-${r}.png`); }),
    ]);

    const [dirt, rubble, dwelling, farm, wellT0, wellT1, wellT2, townhall, townhallT2, tower, auxwell, radio, mill, mine, forge, martialT1, martialT2, storehouse] = await Promise.all([
      Assets.load<Texture>('/sprites/terrain/ground-dirt.png'),
      Assets.load<Texture>('/sprites/terrain/tile-rubble-01.png'),
      Assets.load<Texture>('/sprites/buildings/dwelling-simple-t1.png'),
      Assets.load<Texture>('/sprites/buildings/farm-small-t1.png'),
      Assets.load<Texture>('/sprites/buildings/well-t0.png'),
      Assets.load<Texture>('/sprites/buildings/well-t1.png'),
      Assets.load<Texture>('/sprites/buildings/well-t2.png'),
      Assets.load<Texture>('/sprites/buildings/townhall-t1.png'),
      Assets.load<Texture>('/sprites/buildings/townhall-t2.png'),
      Assets.load<Texture>('/sprites/buildings/stone-tower-t1.png'),
      Assets.load<Texture>('/sprites/buildings/auxwell-t1.png'),
      Assets.load<Texture>('/sprites/buildings/radio-transmitter-t1.png'),
      Assets.load<Texture>('/sprites/buildings/mill-small-t1.png'),
      Assets.load<Texture>('/sprites/buildings/mine-small-t1.png'),
      Assets.load<Texture>('/sprites/buildings/forge-t1.png'),
      Assets.load<Texture>('/sprites/buildings/martial-hall-t1.png'),
      Assets.load<Texture>('/sprites/buildings/martial-hall-t2.png'),
      Assets.load<Texture>('/sprites/buildings/storehouse-t1.png'),
    ]);
    // grime/dust stamp — LINEAR filtered (default) so the feathered rim stays soft, not pixelated
    this.grimeTex = await Assets.load<Texture>('/sprites/decals/grime-stamp.png');
    // ground decals — authored transparent props (128×64): rocks, dead roots, dry grass, log, cracks
    const decalTex: Record<string, Texture> = {};
    await Promise.all(DECAL_TYPES.map(async (n) => {
      const t = await Assets.load<Texture>(`/sprites/decals/${n}.png`);
      t.source.scaleMode = 'nearest';
      decalTex[n] = t;
    }));
    // rubble-field variants (1×1): tile-rubble-02..07 (06 = cistern/"tank"). 01 reuses `rubble`.
    const rubbleVariants: Record<string, Texture> = { 'rubble-01': rubble };
    await Promise.all(['02', '03', '04', '05', '06', '07', '08'].map(async (n) => {
      const t = await Assets.load<Texture>(`/sprites/terrain/tile-rubble-${n}.png`);
      t.source.scaleMode = 'nearest';
      rubbleVariants[`rubble-${n}`] = t;
    }));
    await Promise.all(['01', '02', '03', '04'].map(async (n) => {
      const t = await Assets.load<Texture>(`/sprites/terrain/tile-machinery-${n}.png`);
      t.source.scaleMode = 'nearest';
      rubbleVariants[`machinery-${n}`] = t;
    }));
    // THE SKYLINE's high-rise ruins (2×2, tall) + the squat wreck set (kept: a map saved while the
    // wrecks stood in for the towers may still carry one)
    await Promise.all(['a', 'b', 'c', 'd'].flatMap((v) => [
      Assets.load<Texture>(`/sprites/buildings/building-highrise-ruin-2x2-${v}.png`).then((t) => { t.source.scaleMode = 'nearest'; rubbleVariants[`building-highrise-ruin-2x2-${v}`] = t; }),
      Assets.load<Texture>(`/sprites/buildings/building-rubble-2x2-${v}.png`).then((t) => { t.source.scaleMode = 'nearest'; rubbleVariants[`building-rubble-2x2-${v}`] = t; }),
    ]));
    // the big 4×4 collapsed frame (rare scatter piece — the field's heaviest generic clear)
    const bigRuinTex = await Assets.load<Texture>('/sprites/buildings/building-rubble-4x4.png');
    bigRuinTex.source.scaleMode = 'nearest';
    rubbleVariants['building-rubble-4x4'] = bigRuinTex;
    // the wrecked car + ruined church (2×2 quest landmarks)
    const carTex = await Assets.load<Texture>('/sprites/terrain/tile-rubble-car-01.png');
    carTex.source.scaleMode = 'nearest';
    rubbleVariants['rubble-car-01'] = carTex;
    const churchTex = await Assets.load<Texture>('/sprites/terrain/tile-rubble-church-01.png');
    churchTex.source.scaleMode = 'nearest';
    rubbleVariants['rubble-church-01'] = churchTex;
    const planeTex = await Assets.load<Texture>('/sprites/terrain/tile-rubble-plane-crash-01.png');
    planeTex.source.scaleMode = 'nearest';
    rubbleVariants['rubble-plane-01'] = planeTex;
    // scaffold overlays (shown over a tile with an active job; keyed by footprint via scaffoldKey)
    await Promise.all(['1x1', '2x2', '4x4'].map(async (s) => {
      const t = await Assets.load<Texture>(`/sprites/buildings/scaffold-${s}.png`);
      t.source.scaleMode = 'nearest';
      rubbleVariants[`scaffold-${s[0]}`] = t; // scaffold-1 / scaffold-2 / scaffold-4
    }));
    for (const t of [dirt, rubble, dwelling, farm, wellT0, wellT1, wellT2, townhall, townhallT2, tower, auxwell, radio, mill, mine, forge, martialT1, martialT2, storehouse]) t.source.scaleMode = 'nearest';
    this.spriteTex = { rubble, ...rubbleVariants, dwelling, farm, townhall, 'townhall-t2': townhallT2, tower, mill, mine, forge, storehouse, 'martial-t1': martialT1, 'martial-t2': martialT2, 'auxwell-t1': auxwell, 'radio-t1': radio, 'well-t0': wellT0, 'well-t1': wellT1, 'well-t2': wellT2 };
    // Iso road set: the cut "road-try" cobble pieces (linear-filtered for clean downscale), keyed by
    // 4-bit neighbour mask. 11 explicit rotated pieces; end-caps + isolated fall back to a straight stub.
    const roadIso = (n: string): Promise<Texture> => Assets.load<Texture>(`/sprites/terrain/road-iso/${n}.png`);
    const MASKS = [3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]; // the 11 connected pieces, keyed by their connections
    const isoLoaded = await Promise.all(MASKS.map((m) => roadIso(`m${m}`)));
    const mset: Record<number, Texture> = {};
    MASKS.forEach((m, i) => { mset[m] = isoLoaded[i]!; });
    mset[1] = mset[5]!; mset[4] = mset[5]!; mset[2] = mset[10]!; mset[8] = mset[10]!; mset[0] = mset[5]!; // end-caps + isolated → straight stub
    this.roadTex = mset;
    if (import.meta.env.DEV) (window as unknown as { __wn?: IsoStage }).__wn = this; // dev: tune the alt road set live
    this.decalTex = decalTex;

    // resource-icon textures for the coin-burst loot effect; coinLayer sits on the stage (screen space)
    const coinTex: Record<string, Texture> = {};
    await Promise.all((['biological', 'mineral', 'mechanical', 'gold'] as const).map(async (k) => {
      coinTex[k] = await Assets.load<Texture>(k === 'gold' ? '/sprites/icons/icon-currency-gold.png' : `/sprites/icons/icon-resource-${k}.png`);
    }));
    this.app.stage.addChild(this.coinLayer); // above the world, unaffected by camera pan/zoom
    this.coins = new CoinBurst(this.coinLayer, coinTex);

    this.dirtTex = dirt;
    this.syncFog(); // bakes the ground at the current CLEARING radius (+ the decal layer's children)
    this.world.addChild(this.grimeLayer); // dust/grime stains: above the ground, below decals/roads/objects
    this.world.addChild(this.decalLayer); // cosmetic plants/rocks on the dirt
    this.world.addChild(this.roadLayer); // flat overlay: above dirt, below objects/units
    this.spoils.scene = this.objectLayer; // spoil icons join the sorted scene (depth = landing cell)
    // ONE depth-sorted scene: buildings, rubble, decor AND colonists share this container, each with
    // zIndex = its depth key, so a walker BEHIND a building is occluded by it (isometric-rendering.md
    // §Depth — "render colonists in the same layer as the buildings"). rebuildObjects sweeps only the
    // OBJ_LABEL-tagged children; unit sprites survive rebuilds.
    this.world.addChild(this.objectLayer);
    this.world.addChild(this.waterRanges); // cyan well rings, above buildings so the influence reads
    this.world.addChild(this.fxSys.layer); // dust puffs etc., over the walkers
    this.world.addChild(this.healthbars);
    this.world.addChild(this.jobbars);
    this.world.addChild(this.spoils.floaterLayer); // "+N" gain readouts, above the bars
    this.world.addChild(this.selection);
    this.world.addChild(this.highlight);
    this.drawArrowShape();
    this.world.addChild(this.arrowG);
    // pool of room arrows — one per zone cell, shown/positioned per-frame in bobRoomArrows
    for (let i = 0; i < TOWNHALL_ROOM.length; i++) { const g = new Graphics(); this.drawChevron(g); g.visible = false; g.scale.set(0.82); this.roomArrowLayer.addChild(g); }
    this.world.addChild(this.roomArrowLayer);
    this.world.addChild(this.markLayer); // admin "Mark" overlay (cell coords + click-marks); hidden by default

    await this.syncSaveFromServer(); // durable copy first: newer of (server, cache) wins
    if (!this.load()) this.loadDemo(); // restore saved base, else seed the demo camp
    this.ensureHealth();
    this.drawHealthBars();
    // (decals are built by syncFog — it re-bakes their fog tints whenever THE CLEARING widens)

    // colonists who live in & roam the settlement (population from housing; see survivors.md)
    const sheet = await loadCharacterSheet('/sprites/units/unit-survivor-worker-t1.png');
    this.survivors = new Survivors(this.objectLayer, sheet, (gx, gy) => this.walkable(gx, gy), this.findPath, this.isRoad, this.homeCell(), this.fog);
    this.recomputePopulation();
    this.resumeJobs(); // re-attach (or finish) any timed job that was running when the page reloaded

    this.cam.zoom = 0.62;
    this.centerOn(WELL_CELL.gx + 2, WELL_CELL.gy + 2); // frame the starting well
    this.bindInput();

    this.app.ticker.add((ticker) => {
      const dt = ticker.deltaMS / 1000;
      this.survivors.update(dt);
      this.updateJobs();
      this.updateCamera(dt);
      this.bobArrow(dt);
      this.bobRoomArrows(dt);
      this.coins.update(dt);
      this.fxSys.update(ticker.deltaMS);
      this.spoils.update(ticker.deltaMS);
    });
  }

  /** Draw a blue downward guide chevron into `g` (shared by the single quest arrow + the room arrows). */
  private drawChevron(g: Graphics): void {
    g.clear();
    g.poly([-11, -26, 11, -26, 11, -4, 20, -4, 0, 22, -20, -4, -11, -4])
      .fill(0x33a6e8)
      .stroke({ width: 3, color: 0x0e3550, alpha: 0.95 });
  }
  /** Draw the guide arrow once; positioned/animated in bobArrow. */
  private drawArrowShape(): void {
    this.drawChevron(this.arrowG);
    this.arrowG.visible = false;
  }
  /** Float the guide arrow above its target each frame. */
  private bobArrow(dt: number): void {
    if (!this.arrowCell) return;
    this.arrowT += dt;
    const p = gridToScreen(this.arrowCell.gx, this.arrowCell.gy);
    const lift = 96 + this.arrowCell.n * 22; // clear taller (bigger-footprint) buildings
    this.arrowG.position.set(p.x, p.y - lift + Math.sin(this.arrowT * 3) * 7);
  }

  /** While a 'roomCleared' await is active, float a blue arrow over EVERY still-blocked cell of the zone
   *  (recomputed each frame, so a cleared tile's arrow vanishes the moment its rubble is scavenged). */
  private bobRoomArrows(dt: number): void {
    const step = this.steps()[this.stepIndex];
    const cells = step?.kind === 'await' && step.trigger.until === 'roomCleared' ? step.trigger.cells : null;
    const arrows = this.roomArrowLayer.children as Graphics[];
    if (!cells) { for (const g of arrows) g.visible = false; return; }
    this.roomArrowT += dt;
    let i = 0;
    for (const [gx, gy] of cells) {
      const blocked = this.occupied.has(this.key(gx, gy)) || this.roads.has(this.key(gx, gy));
      if (!blocked) continue;
      const g = arrows[i++];
      if (!g) break; // pool exhausted (shouldn't happen — pool sized to the zone)
      g.visible = true;
      const p = gridToScreen(gx, gy);
      g.position.set(p.x, p.y - 44 + Math.sin(this.roomArrowT * 3 + i * 0.7) * 6); // hover just above the tile, phase-staggered
    }
    for (; i < arrows.length; i++) arrows[i]!.visible = false;
  }

  /** Walkable for survivors: in bounds and not inside a building footprint (roads/dirt are fine). */
  private walkable(gx: number, gy: number): boolean {
    return this.inBounds(gx, gy) && !this.occupied.has(this.key(gx, gy));
  }
  private isRoad = (gx: number, gy: number): boolean => this.roads.has(this.key(gx, gy));

  /** A walkable cell to spawn/return colonists at — the oasis "doorstep" (nearest walkable to the
   * town-hall/well centre). Workers exit and return here. */
  private homeCell = (): { gx: number; gy: number } => {
    const c = this.townhallCenter();
    if (this.walkable(c.gx, c.gy)) return c;
    for (let r = 1; r < 10; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; // ring at radius r
        if (this.walkable(c.gx + dx, c.gy + dy)) return { gx: c.gx + dx, gy: c.gy + dy };
      }
    }
    return c;
  };

  /** 4-dir A* over walkable cells, strongly preferring roads (so colonists stick to them and never
   * cut through buildings/rubble). Returns the waypoint cells after `from` up to `to`, or null. */
  findPath = (from: { gx: number; gy: number }, to: { gx: number; gy: number }): { gx: number; gy: number }[] | null => {
    const W = GRID_COLS;
    if (!this.walkable(to.gx, to.gy)) return null;
    const id = (x: number, y: number): number => y * W + x;
    const sK = id(from.gx, from.gy), gK = id(to.gx, to.gy);
    if (sK === gK) return [];
    const g = new Map<number, number>([[sK, 0]]);
    const came = new Map<number, number>();
    const open = new Set<number>([sK]);
    const heur = (x: number, y: number): number => Math.abs(x - to.gx) + Math.abs(y - to.gy);
    let guard = 0;
    while (open.size && guard++ < 4000) {
      let cur = -1, best = Infinity;
      for (const k of open) { const f = (g.get(k) ?? Infinity) + heur(k % W, Math.floor(k / W)); if (f < best) { best = f; cur = k; } }
      if (cur === gK) break;
      open.delete(cur);
      const cx = cur % W, cy = Math.floor(cur / W);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx, ny = cy + dy;
        if (!this.walkable(nx, ny)) continue;
        const ng = (g.get(cur) ?? Infinity) + (this.isRoad(nx, ny) ? 1 : 4); // roads are 4× cheaper
        const nk = id(nx, ny);
        if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); came.set(nk, cur); open.add(nk); }
      }
    }
    if (!came.has(gK)) return null;
    const path: { gx: number; gy: number }[] = [];
    for (let k = gK; k !== sK; k = came.get(k)!) path.push({ gx: k % W, gy: Math.floor(k / W) });
    return path.reverse();
  };

  /** Wander anchor = the town hall's footprint centre, else the grid middle. */
  private townhallCenter(): { gx: number; gy: number } {
    const th = this.objects.find((o) => o.kind === 'sprite' && o.type === 'townhall');
    if (th && th.kind === 'sprite') {
      const c = (spriteN(th.type, th.tier) - 1) / 2;
      return { gx: Math.round(th.gx + c), gy: Math.round(th.gy + c) };
    }
    return { gx: GRID_COLS / 2, gy: GRID_ROWS / 2 };
  }

  /** Population caps from built buildings. Max colonists = min(housing, food, water). */
  private popCaps(): { housing: number; food: number; water: number } {
    let housing = 0, food = 0, water = 0;
    for (const o of this.objects) {
      if (o.kind !== 'sprite' || o.built === false || !isBuildingType(o.type) || (o.tier ?? 1) < 1) continue; // tier-0 ruin gives nothing
      const t = o.tier ?? 1;
      housing += buildingHousing(o.type, t);
      food += buildingFood(o.type, t);
      water += buildingWater(o.type, t);
    }
    return { housing, food, water };
  }
  /** Total population = the cap (min of the three), but never below the founders. Instant — no trickle. */
  private popTarget(): number {
    const c = this.popCaps();
    return Math.max(STARTING_COLONISTS, Math.min(c.housing, c.food, c.water));
  }
  /** Population = the cap; refresh the survivor pool + HUD (and persist). Recompute on building changes. */
  private recomputePopulation(): void {
    if (!this.survivors) return; // not ready during the first load() in init
    this.colonistsCount = this.popTarget();
    this.survivors.setCenter(this.homeCell());
    this.survivors.setPopulation(this.colonistsCount);
    this.emitStats();
    this.save();
  }

  /** Deterministic cosmetic scatter — same plants/rocks every load (seed = cell hash). */
  private demoDecals(): Decal[] {
    const hash = (x: number, y: number, s = 0): number => {
      let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 2246822519)) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    // Scatter authored ground-prop decals as detail. Kept inside the lit area (inset by FOG_INSET) so a
    // bright decal never sits on a dark fog tile.
    const types = DECAL_TYPES;
    const out: Decal[] = [];
    for (let gy = FOG_INSET; gy < GRID_ROWS - FOG_INSET; gy++) {
      for (let gx = FOG_INSET; gx < GRID_COLS - FOG_INSET; gx++) {
        if (hash(gx, gy) < 0.32) out.push({ gx, gy, type: types[Math.floor(hash(gx, gy, 9) * types.length)]! }); // ~32% of cells (doubled density)
      }
    }
    return out;
  }

  /** Snapshot the CURRENT town as a DEFENSIVE battle base — the exact live layout (buildings + rubble +
   *  decals + roads) plus the loaded textures, so the raid scene can reproduce the home base "down to the
   *  decals" when Axle's Raiders attack. No server round-trip: the town already lives here in memory
   *  (combat.md §2 defenderSnapshot — for single-player defence the snapshot is just your own town). */
  battleSnapshot(): BattleBase {
    const buildings: BattleBuilding[] = [];
    const props: WorldObject[] = [];
    for (const o of this.objects) {
      if (o.kind !== 'sprite') continue;
      if (isBuildingType(o.type)) {
        if (o.built === false) continue; // skip a structure still under construction
        buildings.push({ type: o.type, gx: o.gx, gy: o.gy, tier: o.tier ?? 1, central: o.type === 'well' });
      } else {
        props.push(o); // rubble / cosmetic — rendered exactly, but not attackable
      }
    }
    props.push(...this.cityDecor()); // the dead-city surround, so the defend scene IS the town view
    return {
      cols: GRID_COLS, rows: GRID_ROWS, mode: 'defend',
      buildings, props,
      decals: this.demoDecals(),
      roads: [...this.roads],
      roadTune: { ...this.roadTune },
      tex: { object: this.spriteTex, decal: this.decalTex, road: this.roadTex },
    };
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    if (tool !== 'select') this.clearSelection();
    this.drawHighlight();
    this.drawWaterRanges(); // build tools show the well rings (where you may place)
    this.onTool?.(tool);
    this.emitQuest(); // tool change shifts the build-guide phase (menu → placement → collect)
    // Deliberate ONE-TIME tutorial nudge: frame the single legal spot for the first Stone Tower only.
    // (No generic "focus the lone spot" for other builds — it framed blank ground for the farm/house.)
    if (tool === 'tower') {
      const spots = this.validPlacements(tool);
      if (spots.length === 1) this.focusCell(spots[0]!.gx, spots[0]!.gy, FOOTPRINT[tool]);
    }
  }

  // --- placement state ---
  private key(gx: number, gy: number): string { return `${gx},${gy}`; }
  private footprint(gx: number, gy: number, n: number): [number, number][] {
    const cells: [number, number][] = [];
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) cells.push([gx + dx, gy + dy]);
    return cells;
  }
  private nOf(o: WorldObject): number { return o.kind === 'building' ? o.n : o.kind === 'sprite' ? spriteN(o.type, o.tier) : 1; }
  private occupy(o: WorldObject): void { for (const [x, y] of this.footprint(o.gx, o.gy, this.nOf(o))) this.occupied.add(this.key(x, y)); }
  private inBounds(x: number, y: number): boolean { return x >= 0 && y >= 0 && x < GRID_COLS && y < GRID_ROWS; }
  private valid(gx: number, gy: number, n: number): boolean {
    for (const [x, y] of this.footprint(gx, gy, n)) {
      const k = this.key(x, y);
      if (!this.inBounds(x, y) || this.occupied.has(k) || this.roads.has(k)) return false;
    }
    return true;
  }

  /** True if an N×N footprint at (gx,gy) touches the road network — any road cell orthogonally
   * adjacent to its border. Buildings must connect to a road (the well's auto-laid ring seeds it;
   * the network then grows outward as the player lays more road). */
  private roadAdjacent(gx: number, gy: number, n: number): boolean {
    for (let x = gx; x < gx + n; x++) if (this.roads.has(this.key(x, gy - 1)) || this.roads.has(this.key(x, gy + n))) return true;
    for (let y = gy; y < gy + n; y++) if (this.roads.has(this.key(gx - 1, y)) || this.roads.has(this.key(gx + n, y))) return true;
    return false;
  }

  /** All placed water wells (oasis well + aux wells) — they project the buildable "water range". */
  private waterWells(): (WorldObject & { kind: 'sprite' })[] {
    // only FINISHED wells project water range — a construction site gives no water (owner,
    // 2026-07-03: an unbuilt Auxiliary Well was already casting its ring). The tier-0 OASIS ruin
    // still counts (the tutorial builds inside its plaza before the repair).
    return this.objects.filter((o): o is WorldObject & { kind: 'sprite' } =>
      o.kind === 'sprite' && WATER_RANGE[o.type] !== undefined && o.built !== false && !o.work);
  }
  /** Is an N×N footprint at (gx,gy) inside some well's water range? (You can only build in the rings.) */
  private withinWaterRange(gx: number, gy: number, n: number): boolean {
    const cx = gx + (n - 1) / 2, cy = gy + (n - 1) / 2;
    for (const w of this.waterWells()) {
      const wn = this.nOf(w);
      const d = Math.hypot(cx - (w.gx + (wn - 1) / 2), cy - (w.gy + (wn - 1) / 2));
      if (d <= WATER_RANGE[w.type]!) return true;
    }
    return false;
  }
  /** Cyan well-influence rings — drawn while a build tool is active or a well is selected. */
  private drawWaterRanges(): void {
    const buildMode = !!SPRITE_TOOL[this.tool] || this.tool === 'road';
    const sel = this.selected && 'obj' in this.selected ? this.selected.obj : null;
    const wellSelected = !!sel && sel.kind === 'sprite' && WATER_RANGE[sel.type] !== undefined;
    const towerSelected = !!sel && sel.kind === 'sprite' && sel.type === 'tower';
    this.waterRanges.clear();
    if (!buildMode && !wellSelected && !towerSelected) { this.waterRanges.visible = false; return; }
    this.waterRanges.visible = true;
    if (buildMode || wellSelected) { // cyan well-influence rings
      for (const w of this.waterWells()) {
        const wn = this.nOf(w);
        const c = gridToScreen(w.gx + (wn - 1) / 2, w.gy + (wn - 1) / 2);
        const r = WATER_RANGE[w.type]!;
        this.waterRanges.ellipse(c.x, c.y, r * HALF_W * Math.SQRT2, r * HALF_H * Math.SQRT2)
          .fill({ color: 0x46c3ff, alpha: 0.06 }).stroke({ width: 2, color: 0x46c3ff, alpha: 0.6 });
      }
    }
    // PLACEMENT PREVIEW: while a WELL tool is active, show where the NEW well's water range will
    // reach at the cursor (owner, 2026-07-04) — a brighter ring so it reads as "the one you're adding".
    const toolType = SPRITE_TOOL[this.tool];
    if (toolType && WATER_RANGE[toolType] !== undefined && this.hovered) {
      const pn = FOOTPRINT[this.tool];
      const c = gridToScreen(this.hovered.gx + (pn - 1) / 2, this.hovered.gy + (pn - 1) / 2);
      const r = WATER_RANGE[toolType]!;
      this.waterRanges.ellipse(c.x, c.y, r * HALF_W * Math.SQRT2, r * HALF_H * Math.SQRT2)
        .fill({ color: 0x8fe3ff, alpha: 0.10 }).stroke({ width: 2.5, color: 0xa8ecff, alpha: 0.95 });
    }
    if (towerSelected && sel) { // red defense-tower fire ring
      const tn = this.nOf(sel);
      const c = gridToScreen(sel.gx + (tn - 1) / 2, sel.gy + (tn - 1) / 2);
      this.waterRanges.ellipse(c.x, c.y, TOWER_RANGE * HALF_W * Math.SQRT2, TOWER_RANGE * HALF_H * Math.SQRT2)
        .fill({ color: 0xff3a2a, alpha: 0.08 }).stroke({ width: 2, color: 0xff4030, alpha: 0.7 });
    }
  }

  /** The object whose footprint covers cell (gx,gy), or null. */
  private objectAt(gx: number, gy: number): WorldObject | null {
    for (const o of this.objects) {
      const n = this.nOf(o);
      if (gx >= o.gx && gx < o.gx + n && gy >= o.gy && gy < o.gy + n) return o;
    }
    return null;
  }
  private rebuildOccupied(): void {
    this.occupied.clear();
    for (const o of this.objects) this.occupy(o);
  }
  /** Delete tool: roads lift instantly; buildings start the RECYCLE job (colonist/scaffold/✓ +
   * half-cost refund — same flow as the info panel's RECYCLE button); other scatter goes instantly. */
  private removeAt(gx: number, gy: number): void {
    const k = this.key(gx, gy);
    if (this.roads.has(k)) {
      this.roads.delete(k);
      this.rebuildRoads();
      this.drawHighlight();
      this.save();
      return;
    }
    const obj = this.objectAt(gx, gy);
    if (!obj || obj.kind !== 'sprite') return;
    if (isBuildingType(obj.type)) this.startRecycle(obj);
    else this.removeObject(obj);
    this.drawHighlight();
  }

  /** Admin "Mark" tool: toggle the cell-coordinate overlay + click-to-mark mode. */
  toggleMarkMode(): void {
    this.markMode = !this.markMode;
    if (this.markMode) { this.setTool('select'); this.buildMarkLabels(); }
    else this.markLayer.removeChildren();
    this.markLayer.visible = this.markMode;
    this.drawMarkHighlights();
    this.emitMarks();
  }
  /** Click toggles a cell in/out of the marked set. */
  private toggleMark(gx: number, gy: number): void {
    const i = this.marks.findIndex((m) => m.gx === gx && m.gy === gy);
    if (i >= 0) this.marks.splice(i, 1);
    else this.marks.push({ gx, gy });
    this.drawMarkHighlights();
    this.emitMarks();
  }
  /** Clear all marks (UI button). */
  clearMarks(): void {
    this.marks = [];
    this.drawMarkHighlights();
    this.emitMarks();
  }
  /** Push a FRESH copy of the marks (or null when off) so React always re-renders. */
  private emitMarks(): void {
    this.onMarks?.(this.markMode ? this.marks.map((m) => ({ ...m })) : null);
  }
  /** Build the static cell-coordinate labels once (they live in world space, so they pan/zoom). */
  private buildMarkLabels(): void {
    this.markLayer.removeChildren();
    this.markLayer.addChild(this.markHighlights); // highlights under the labels
    for (let gy = 0; gy < GRID_ROWS; gy++) {
      for (let gx = 0; gx < GRID_COLS; gx++) {
        const p = gridToScreen(gx, gy);
        const t = new Text({ text: `${gx},${gy}`, style: { fontFamily: 'monospace', fontSize: 10, fontWeight: 'normal', fill: 0x9ff4ff, stroke: { color: 0x06121a, width: 3 } } });
        t.anchor.set(0.5);
        t.position.set(p.x, p.y);
        this.markLayer.addChild(t);
      }
    }
  }
  /** Redraw the gold diamonds over the currently-marked cells. */
  private drawMarkHighlights(): void {
    const g = this.markHighlights;
    g.clear();
    if (!this.markMode) return;
    for (const m of this.marks) {
      const p = gridToScreen(m.gx, m.gy);
      g.poly([p.x, p.y - HALF_H, p.x + HALF_W, p.y, p.x, p.y + HALF_H, p.x - HALF_W, p.y]).fill({ color: 0xffc44a, alpha: 0.4 });
    }
  }

  private place(): void {
    const h = this.hovered;
    if (!h) return;
    if (this.markMode) { this.toggleMark(h.gx, h.gy); return; } // admin Mark tool: click toggles a cell
    if (this.tool === 'select') {
      this.selectAt(h.gx, h.gy);
      return;
    }
    if (this.tool === 'delete') {
      this.removeAt(h.gx, h.gy);
      return;
    }
    if (this.tool === 'road') {
      if (this.roads.size >= this.roadCap()) return; // road cap (1 without a Town Hall, 100 at TH-1)
      if (!this.valid(h.gx, h.gy, 1)) return; // road can't overlap an object or another road
      this.roads.add(this.key(h.gx, h.gy));
      this.rebuildRoads();
      this.drawHighlight();
      this.save();
      return;
    }
    const n = FOOTPRINT[this.tool];
    if (!this.valid(h.gx, h.gy, n)) return;
    const spriteType = SPRITE_TOOL[this.tool];
    if (!spriteType) return;
    const isBuilding = isBuildingType(spriteType);
    if (isBuilding && this.atCap(spriteType)) return; // already have the max of this building
    if (isBuilding && this.gatedByTownhall(spriteType)) return; // needs a Town Hall first
    if (isBuilding && !this.roadAdjacent(h.gx, h.gy, n)) return; // must connect to the road network
    if (isBuilding && !this.withinWaterRange(h.gx, h.gy, n)) return; // must sit inside a well's water range
    if (isBuilding && !this.canAfford(buildingCost(spriteType))) return; // can't afford the cost
    if (isBuilding && !this.requireIdle(this.crewFor(spriteType))) return; // not enough free colonists → warning
    const obj: WorldObject = {
      kind: 'sprite',
      type: spriteType,
      gx: h.gx,
      gy: h.gy,
      tier: 1,
      ...(isBuilding ? { health: buildingMaxHealth(spriteType, 1), built: false } : {}),
    };
    if (isBuilding) this.spend(buildingCost(spriteType)); // deduct the build cost up front
    this.objects.push(obj);
    this.occupy(obj);
    if (isBuilding && obj.kind === 'sprite') this.startConstruction(obj, n); // buildings are raised by a colonist
    this.rebuildObjects();
    this.drawHealthBars();
    this.drawHighlight();
    this.save();
    if (isBuilding) this.setTool('select'); // one placed → back to select so you don't build another by accident
  }

  /** Can the player pay this build cost? (gold + the three resources). */
  private canAfford(cost: BuildCost): boolean {
    return (this.resources.biological >= (cost.biological ?? 0) &&
      this.resources.mineral >= (cost.mineral ?? 0) &&
      this.resources.mechanical >= (cost.mechanical ?? 0) &&
      this.resources.gold >= (cost.gold ?? 0));
  }
  /** Deduct a build cost from the player's resources and refresh the HUD. */
  private spend(cost: BuildCost): void {
    this.resources.biological -= cost.biological ?? 0;
    this.resources.mineral -= cost.mineral ?? 0;
    this.resources.mechanical -= cost.mechanical ?? 0;
    this.resources.gold -= cost.gold ?? 0;
    this.emitStats();
  }

  /** How many of a building type the player currently has placed (for the Store's X/cap readout). */
  buildingCount(type: string): number {
    return this.objects.filter((o) => o.kind === 'sprite' && o.type === type).length;
  }
  /** This type needs a Town Hall first. Without one you can only build the Town Hall + Stone Tower. */
  requiresTownhall(type: string): boolean {
    return type !== 'townhall' && type !== 'tower';
  }
  /** True if placing this building is blocked because there's no Town Hall yet. */
  private gatedByTownhall(type: string): boolean {
    return this.requiresTownhall(type) && this.buildingCount('townhall') === 0;
  }

  /** FOG = WATER: one fog lens per WORKING water source (built, tier ≥ 1 — a T0 ruin or a
   *  construction site gives no light), radius = its water range + FOG_WATER_BONUS. No water at all →
   *  the default campfire lens on the ruined oasis. */
  private fogLenses(): FogLens[] {
    const lenses: FogLens[] = [];
    for (const o of this.waterWells()) {
      if (o.built === false || (o.tier ?? 1) < 1) continue;
      const c = (this.nOf(o) - 1) / 2;
      lenses.push({ cx: o.gx + c, cy: o.gy + c, r: WATER_RANGE[o.type]! + FOG_WATER_BONUS });
    }
    if (!lenses.length) lenses.push({ cx: WELL_CX, cy: WELL_CY, r: FOG_T0_REVEAL });
    return lenses;
  }
  /** Tier of the player's (built) Town Hall — 0 if none. Drives every building's cap. */
  townhallTier(): number {
    return this.builtTierOf('townhall');
  }
  /** Highest BUILT tier of a type on the field — 0 if none (an in-flight upgrade counts as its
   *  current tier: the new tier only lands on collect). */
  private builtTierOf(type: BuildingType): number {
    let t = 0;
    for (const o of this.objects) {
      if (o.kind === 'sprite' && o.built !== false && o.type === type) t = Math.max(t, o.tier ?? 1);
    }
    return t;
  }
  /** Unmet BUILDING prerequisites of a tier (labels for the panel/warning). Tech gates wait for the
   *  research system — enforcing them today would wall content nothing can unlock (game-state.md). */
  private unmetTierRequires(next: TierDef): string[] {
    return (next.requires ?? [])
      .filter((r) => r.building !== undefined && this.builtTierOf(r.building) < (r.tier ?? 1))
      .map((r) => buildingName(r.building!, r.tier ?? 1));
  }
  /** Current build cap of a type at the player's Town Hall tier (for the Store's X/cap readout). */
  capFor(type: BuildingType): number {
    return buildingCap(type, this.townhallTier());
  }
  /** Road-tile cap at the player's Town Hall tier — straight from the catalog caps table, like every building. */
  roadCap(): number {
    return buildingCap('road', this.townhallTier());
  }
  /** Roads laid so far (the X in the Store's X/cap readout). */
  roadCount(): number {
    return this.roads.size;
  }
  /** Roads are only freely buildable once a Town Hall is founded (raises the cap from 1 → 100). */
  roadsUnlocked(): boolean {
    return this.townhallTier() > 0;
  }

  /** True when the player already has the build cap of this building type. */
  private atCap(type: string): boolean {
    if (!isBuildingType(type)) return false;
    const count = this.objects.filter((o) => o.kind === 'sprite' && o.type === type).length;
    return count >= this.capFor(type);
  }

  /** Open a build site: reserve a colonist, send a survivor to work, and time the raise. */
  private startConstruction(obj: WorldObject & { kind: 'sprite' }, n: number): void {
    this.startJob('build', obj, this.crewFor(obj.type), buildMs(n));
  }
  /** The colonist crew this building's jobs need (the Details panel's "Colonists Required";
   *  owner 2026-07-04: Town Hall + Stone Tower = 5 for build/upgrade/recycle). Default 1. */
  private crewFor(type: string, tier = 1): number {
    return isBuildingType(type) ? (tierDef(type, tier).colonistsRequired ?? BUILD_COLONISTS) : BUILD_COLONISTS;
  }

  /** Begin a timed job: reserve + dispatch colonists, raise the scaffold, and arm the work. The bar
   * shows a visible 10% while the worker walks over; the authoritative wall-clock (start→end) only
   * begins on arrival (updateJobs), so progress can't run before anyone's on site. Frame-independent
   * and hack-resistant once started (a client can't shrink end−start to finish early). */
  private startJob(kind: BuildingWork['kind'], obj: WorldObject & { kind: 'sprite' }, need: number, durationMs: number): void {
    // travelling: the bar sits at 10% and the clock only starts once a worker reaches the site (see updateJobs)
    obj.work = { kind, need, dur: durationMs, start: 0, end: 0 };
    this.dispatchWorkers(obj, need);
    this.rebuildObjects(); // raise the scaffold over the tile (build hides the structure; repair/scavenge overlay it)
    this.save(); // persist start/end so a reload resumes the same timer
    this.emitStats();
  }

  /** Send up to `need` survivors to stand around the building's footprint while it's worked. */
  private dispatchWorkers(obj: WorldObject & { kind: 'sprite' }, need: number): Worker[] {
    const spots = need > 0 ? this.workSpots(obj.gx, obj.gy, spriteN(obj.type, obj.tier), need) : []; // 0-cost = no worker
    const workers: Worker[] = [];
    for (const s of spots) {
      const w = this.survivors?.dispatch(s);
      if (w) workers.push(w);
    }
    this.jobs.push({ obj, workers });
    return workers;
  }

  /** True if this building already has a job running (avoid double-starting). */
  private hasJob(obj: WorldObject): boolean {
    return obj.kind === 'sprite' && !!obj.work;
  }

  /** After a reload: re-attach workers to every running job. Jobs whose clock already elapsed come back
   * in the READY state (their scaffold + collect button persist) — the player still has to collect them. */
  private resumeJobs(): void {
    for (const o of this.objects) {
      if (o.kind !== 'sprite' || !o.work) continue;
      this.dispatchWorkers(o, o.work.need); // re-send colonists; ready ones just stand by for the click
    }
    this.recomputePopulation();
    this.readySig = '';
    this.emitReadyJobs();
    this.checkScript();
  }

  /** Up to `count` walkable cells around a footprint for workers to stand on — NEAREST to the
   * oasis first (workers spawn there and walk over, so they stop at the first edge they reach
   * instead of trudging around to the south front — owner, 2026-07-02). */
  private workSpots(gx: number, gy: number, n: number, count: number): { gx: number; gy: number }[] {
    const ring = [
      ...Array.from({ length: n }, (_, i) => ({ gx: gx + i, gy: gy + n })), // south row
      ...Array.from({ length: n }, (_, i) => ({ gx: gx + n, gy: gy + i })), // east col
      ...Array.from({ length: n }, (_, i) => ({ gx: gx - 1, gy: gy + i })), // west col
      ...Array.from({ length: n }, (_, i) => ({ gx: gx + i, gy: gy - 1 })), // north row
    ];
    const home = this.homeCell();
    const spots = ring
      .filter((c) => this.walkable(c.gx, c.gy))
      .sort((a, b) => Math.hypot(a.gx - home.gx, a.gy - home.gy) - Math.hypot(b.gx - home.gx, b.gy - home.gy))
      .slice(0, Math.max(1, count));
    return spots.length ? spots : [{ gx: gx + Math.floor(n / 2), gy: gy + Math.floor(n / 2) }];
  }

  /** Reconcile live jobs each frame. A job whose timer elapsed does NOT auto-finish — it waits in a
   * READY state (scaffold up, workers standing by) for the player to click COLLECT (see collectJob).
   * Here we only drop jobs whose target was deleted/cancelled, then refresh the collect overlay + bars. */
  private updateJobs(): void {
    let changed = false;
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      const job = this.jobs[i]!;
      const o = job.obj;
      if (!this.objects.includes(o) || !o.work) {
        // building deleted (or work cleared) mid-job → cancel: release the workers
        job.workers.forEach((w) => this.survivors.release(w));
        delete o.work;
        this.jobs.splice(i, 1);
        changed = true;
      }
    }
    // a travelling job's clock starts the moment a worker reaches the site (the bar sits at 10% until then)
    const now = Date.now();
    for (const job of this.jobs) {
      const w = job.obj.work;
      if (w && w.start === 0 && (job.workers.length === 0 || job.workers.some((wk) => wk.unit.isIdle()))) {
        w.start = now;
        w.end = now + w.dur;
        changed = true;
      }
    }
    if (changed) {
      this.rebuildOccupied();
      this.rebuildObjects();
      this.drawHealthBars();
      this.emitStats();
      this.save();
    }
    this.maybeEmitReady();
    this.drawJobProgress();
    // live HARVEST readout: a selected producer's buffer/timer tick while its panel is open
    if (this.selected && 'obj' in this.selected && this.selected.obj.kind === 'sprite' && PRODUCERS[this.selected.obj.type]) {
      const now = Date.now();
      if (now - this.lastMillEmit >= 1000) { this.lastMillEmit = now; this.emitSelectedInfo(); }
    }
  }
  private lastMillEmit = 0;

  /** A READY job's ✓ was clicked. Most jobs finalize immediately; a BUILD whose catalog entry
   * carries a `completionParts` bill (the Auxiliary Well: 1× Car Battery) instead opens the
   * "you need these items to complete your building" panel and waits for {@link confirmCompletion}.
   * Closing the panel changes nothing — the job stays READY, the ✓ stays up. */
  collectJob(gx: number, gy: number): void {
    const job = this.readyJobAt(gx, gy);
    if (!job) {
      // no job here → maybe a FULL producer's ✓ (its buffer stalled at cap): harvest it
      const producer = this.fullMills().find((o) => o.gx === gx && o.gy === gy);
      if (producer) { this.harvestProducer(producer); this.readySig = ''; this.emitReadyJobs(); }
      return;
    }
    const o = job.obj;
    if (o.work!.kind === 'build' && isBuildingType(o.type)) {
      const bill = buildingCompletionParts(o.type);
      const ids = Object.keys(bill);
      if (ids.length > 0) {
        this.onCompletion?.({
          gx, gy,
          name: buildingName(o.type, o.tier ?? 1),
          parts: ids.map((id) => ({ id, name: ITEMS[id]?.name ?? id, icon: itemIconPath(id), need: bill[id]! })),
        });
        return;
      }
    }
    this.finalizeJob(job);
  }

  /** FINISH on the completion panel: spend the parts bill, then finalize the gated build job.
   * Re-verifies supply against the live inventory (the button is disabled when short, but the state
   * may have drifted) — when short it just leaves the panel up, counts refreshed via emitStats. */
  confirmCompletion(gx: number, gy: number): void {
    const job = this.readyJobAt(gx, gy);
    if (!job || job.obj.work!.kind !== 'build' || !isBuildingType(job.obj.type)) { this.onCompletion?.(null); return; }
    const bill = buildingCompletionParts(job.obj.type);
    for (const [id, need] of Object.entries(bill)) if ((this.parts[id] ?? 0) < need) return; // still short — panel stays up
    for (const [id, need] of Object.entries(bill)) {
      const left = (this.parts[id] ?? 0) - need;
      if (left > 0) this.parts[id] = left;
      else delete this.parts[id];
    }
    this.onCompletion?.(null);
    this.finalizeJob(job); // emits stats + saves, so the parts spend is persisted with the finished build
  }

  /** The READY job at (gx,gy) — timer elapsed, awaiting the player — or undefined. */
  private readyJobAt(gx: number, gy: number): Job | undefined {
    const now = Date.now();
    return this.jobs.find((j) => j.obj.gx === gx && j.obj.gy === gy && j.obj.work && j.obj.work.start > 0 && now >= j.obj.work.end);
  }

  /** Finalize a READY job: apply the result, award salvage/refund, send the workers home, clear the scaffold. */
  private finalizeJob(job: Job): void {
    const o = job.obj;
    const kind = o.work!.kind;
    const removed = kind === 'scavenge' || kind === 'recycle';
    if (kind === 'build') o.built = true;
    else if (kind === 'repair') this.repairComplete(o); // tier 0 → 1
    else if (kind === 'upgrade') { // tier+1 lands on collect — same flow as a build (owner, 2026-07-03)
      o.tier = (o.tier ?? 1) + 1;
      if (isBuildingType(o.type)) o.health = buildingMaxHealth(o.type, o.tier);
    } else if (kind === 'recycle') { // torn down → half the build cost + ALL completion parts come back
      // (owner, 2026-07-03: recycling the aux well must recover its Car Battery — parts are
      // components you unbolt, not materials that burn)
      const parts = isBuildingType(o.type) ? completionPartsThroughTier(o.type, o.tier ?? 1) : {};
      for (const [id, qty] of Object.entries(parts)) this.parts[id] = (this.parts[id] ?? 0) + qty;
      this.presentSpoils(o, this.refundCost(o, 0.5), parts);
      this.objects = this.objects.filter((x) => x !== o);
    } else { this.grantSalvage(o); this.objects = this.objects.filter((x) => x !== o); this.scavengedCount++; } // scavenge → cleared + salvage paid
    delete o.work;
    // a producer starts accruing the moment it stands (continuous model — see MILL_RATE_MS)
    if (kind === 'build' && PRODUCERS[o.type]) o.prodAt = Date.now();
    job.workers.forEach((w) => this.survivors.release(w)); // workers go home
    this.jobs.splice(this.jobs.indexOf(job), 1);
    this.rebuildOccupied();
    this.rebuildObjects();
    this.drawHealthBars();
    this.recomputePopulation();
    if (this.selected && 'obj' in this.selected && this.selected.obj === o) {
      if (removed) this.clearSelection();
      else this.selectAt(o.gx, o.gy); // refresh the panel for the finished building
    }
    this.emitStats();
    this.save();
    this.checkScript(); // a building finished / well repaired → maybe a quest is done
    this.readySig = '';
    this.emitReadyJobs(); // refresh the collect overlay (this one's gone)
  }

  /** Push the collect-button overlay only when the ready set changes (cheap per-frame guard). */
  private maybeEmitReady(): void {
    const now = Date.now();
    const sig = [
      ...this.jobs
        .filter((j) => j.obj.work && j.obj.work.start > 0 && now >= j.obj.work.end)
        .map((j) => `${j.obj.gx},${j.obj.gy}`),
      ...this.fullMills().map((o) => `H${o.gx},${o.gy}`), // a buffer hitting FULL raises the ✓
    ]
      .sort()
      .join('|');
    if (sig !== this.readySig) {
      this.readySig = sig;
      this.emitReadyJobs();
    }
  }

  /** Emit a collect-button view for every READY job (timer elapsed), anchored over its scaffold. */
  emitReadyJobs(): void {
    const now = Date.now();
    const views: ReadyView[] = [];
    for (const job of this.jobs) {
      const o = job.obj;
      if (!o.work || o.work.start === 0 || now < o.work.end) continue;
      const n = spriteN(o.type, o.tier);
      const c = (n - 1) / 2;
      const p = gridToScreen(o.gx + c, o.gy + c);
      views.push({
        gx: o.gx,
        gy: o.gy,
        x: p.x * this.cam.zoom + this.cam.x,
        y: p.y * this.cam.zoom + this.cam.y,
        kind: o.work.kind,
        type: o.type,
        label: o.work.kind === 'build' ? 'Build' : o.work.kind === 'repair' ? 'Repair' : o.work.kind === 'recycle' ? 'Recycle' : o.work.kind === 'upgrade' ? 'Upgrade' : 'Salvage',
      });
    }
    // a FULL producer wears the same ✓ — production is stalled until someone harvests it
    for (const o of this.fullMills()) {
      const n = spriteN(o.type, o.tier);
      const c = (n - 1) / 2;
      const p = gridToScreen(o.gx + c, o.gy + c);
      views.push({
        gx: o.gx,
        gy: o.gy,
        x: p.x * this.cam.zoom + this.cam.x,
        y: p.y * this.cam.zoom + this.cam.y,
        kind: 'harvest',
        type: o.type,
        label: 'Harvest',
      });
    }
    this.onReadyJobs?.(views);
  }

  /** Promote a repaired building one tier (the well: ruin → Well of Hope). */
  private repairComplete(o: WorldObject & { kind: 'sprite' }): void {
    o.tier = (o.tier ?? 0) + 1;
    if (isBuildingType(o.type)) o.health = buildingMaxHealth(o.type, o.tier);
    // repairing the OASIS well brings the colony to life: a squad of scouts arrives with the settlers
    if (o.type === 'well' && o.tier === 1) this.fighters.scout = (this.fighters.scout ?? 0) + WELL_REPAIR_SCOUTS;
  }

  /** Progress bars over buildings under construction. */
  private drawJobProgress(): void {
    const g = this.jobbars;
    g.clear();
    const now = Date.now();
    for (const job of this.jobs) {
      const o = job.obj;
      if (!o.work || (o.work.start > 0 && now >= o.work.end)) continue; // ready jobs show COLLECT, not a bar
      const n = spriteN(o.type, o.tier);
      const c = (n - 1) / 2;
      const p = gridToScreen(o.gx + c, o.gy + c);
      const w = 48;
      const h = 7;
      const x = p.x - w / 2;
      const y = p.y - (58 + n * 16); // float above the structure
      const frac = o.work.start === 0
        ? 0.1 // travelling: a visible 10% while the worker walks over
        : Math.max(0.1, Math.min(1, 0.1 + 0.9 * (now - o.work.start) / (o.work.end - o.work.start)));
      g.rect(x - 1, y - 1, w + 2, h + 2).fill({ color: 0x0e_10_0a, alpha: 0.85 }); // border/bg
      g.rect(x, y, w, h).fill(0x2a_2c_24);
      g.rect(x, y, w * frac, h).fill(0xe0_c34a);
    }
  }

  /** Fill in health on any building sprite that lacks it (older saves / demo). */
  private ensureHealth(): void {
    for (const o of this.objects) {
      if (o.kind === 'sprite' && isBuildingType(o.type) && o.health === undefined) {
        o.health = buildingMaxHealth(o.type, o.tier ?? 1);
      }
    }
  }

  // --- selection ---
  private labelOf(o: WorldObject): string {
    if (o.kind === 'sprite') {
      if (isBuildingType(o.type)) return buildingName(o.type, o.tier ?? 1);
      return LABELS[o.type] ?? (isRubble(o.type) ? scatterLabel(o.type) : o.type);
    }
    if (o.kind === 'building') return 'Building';
    return 'Unit';
  }
  private selectAt(gx: number, gy: number): void {
    const obj = this.objectAt(gx, gy);
    const k = this.key(gx, gy);
    if (obj) this.selected = { obj };
    else if (this.roads.has(k)) this.selected = { road: k };
    else this.selected = null;
    this.drawSelection();
    this.emitSelectedInfo();
    this.emitScavenge();
    this.drawWaterRanges(); // selecting a well shows all water rings
  }

  /** Screen-px centre of an N×N footprint at (gx,gy) — for anchoring the info panel over a building. */
  private screenOf(gx: number, gy: number, n: number): { x: number; y: number } {
    const c = (n - 1) / 2;
    const p = gridToScreen(gx + c, gy + c);
    return { x: p.x * this.cam.zoom + this.cam.x, y: p.y * this.cam.zoom + this.cam.y };
  }
  /** Build + push the info-panel view for the current selection (with screen anchor). Rubble → null. */
  private emitSelectedInfo(): void {
    const sel = this.selected;
    if (!sel) { this.onSelect?.(null); return; }
    if ('road' in sel) {
      const [gx, gy] = sel.road.split(',').map(Number) as [number, number];
      this.onSelect?.({ kind: 'road', label: 'Road', gx, gy, n: 1, ...this.screenOf(gx, gy, 1) });
      return;
    }
    const obj = sel.obj;
    if (obj.kind === 'sprite' && isRubble(obj.type)) { this.onSelect?.(null); return; } // rubble → scavenge popup
    const n = this.nOf(obj);
    const info: SelectedInfo = { kind: 'object', label: this.labelOf(obj), gx: obj.gx, gy: obj.gy, n, recyclable: true, ...this.screenOf(obj.gx, obj.gy, n) };
    if (obj.kind === 'sprite' && isBuildingType(obj.type)) {
      const tier = obj.tier ?? 1;
      info.tier = tier;
      info.maxHealth = buildingMaxHealth(obj.type, tier);
      info.health = obj.health ?? info.maxHealth;
      info.canUpgrade = tier < maxTier(obj.type);
      if (info.canUpgrade && tier >= 1) { // show the next tier's name + price + unmet gates on the panel
        const next = tierDef(obj.type, tier + 1);
        const cost = next.cost ?? {};
        const upParts = next.completionParts ?? {};
        info.upgrade = {
          name: next.name,
          cost: [
            ...(['biological', 'mineral', 'mechanical'] as const)
              .filter((r) => (cost[r] ?? 0) > 0)
              .map((r) => ({ icon: `/sprites/icons/icon-resource-${r}.png`, need: cost[r]!, have: this.resources[r] })),
            // named salvage parts the upgrade also consumes (owner, 2026-07-07) — same {icon,need,have} row
            ...Object.entries(upParts).map(([id, need]) => ({ icon: itemIconPath(id), need, have: this.parts[id] ?? 0 })),
          ],
          needs: this.unmetTierRequires(next),
        };
      }
      const res = PRODUCERS[obj.type];
      if (res && obj.built !== false && !obj.work) { // the HARVEST panel readout
        const stock = this.millStock(obj);
        info.harvest = { amount: stock.amount, cap: MILL_BUFFER, msToFull: stock.msToFull, icon: `/sprites/icons/icon-resource-${res}.png` };
      }
      info.recyclable = obj.type !== 'well'; // the OASIS well is unique — can't be recycled
      if (tier >= 1) { // a built building (not a tier-0 ruin) contributes its caps
        info.housing = buildingHousing(obj.type, tier);
        info.food = buildingFood(obj.type, tier);
        info.water = buildingWater(obj.type, tier);
      }
    }
    this.onSelect?.(info);
  }

  /** Is the currently-selected thing a rubble piece? */
  private selectedRubble(): (WorldObject & { kind: 'sprite' }) | null {
    const sel = this.selected;
    if (!sel || 'road' in sel || sel.obj.kind !== 'sprite' || !isRubble(sel.obj.type)) return null;
    return sel.obj;
  }

  /** Push the scavenge windowlet view (anchored over the selected rubble), or null if none selected. */
  private emitScavenge(): void {
    const o = this.selectedRubble();
    if (!o) {
      this.onScavenge?.(null);
      return;
    }
    const n = spriteN(o.type, o.tier);
    const c = (n - 1) / 2;
    const p = gridToScreen(o.gx + c, o.gy + c);
    const cost = scavengeCost(o.type);
    this.onScavenge?.({
      x: p.x * this.cam.zoom + this.cam.x, // world → screen px
      y: p.y * this.cam.zoom + this.cam.y,
      label: scatterLabel(o.type),
      colonists: cost.colonists,
      seconds: cost.seconds,
      endsAt: o.work?.kind === 'scavenge' && o.work.start > 0 ? o.work.end : null,
      scavenging: o.work?.kind === 'scavenge',
      yield: scavengeYield(o.type, o.gx, o.gy),
      parts: Object.entries(IsoStage.rubbleParts(o)).map(([id, qty]) => ({
        id, qty,
        name: ITEMS[id]?.name ?? id,
        icon: ITEMS[id]?.hasIcon ? itemIconPath(id) : null,
      })),
      canStore: this.storageCap() > 0,
      inWaterRange: this.withinWaterRange(o.gx, o.gy, n),
    });
  }

  /** Start clearing the selected rubble — a timed scavenge job (removes it on completion). */
  scavengeSelected(): void {
    const o = this.selectedRubble();
    if (!o || o.work) return;
    if (this.storageCap() <= 0) return; // no storage yet (Tier-0 well) → can't salvage; repair the well first
    if (!this.withinWaterRange(o.gx, o.gy, spriteN(o.type, o.tier))) return; // crews only work inside the water lines
    const cost = scavengeCost(o.type);
    if (!this.requireIdle(cost.colonists)) return; // not enough free colonists → NEED MORE COLONISTS warning
    this.startJob('scavenge', o, cost.colonists, cost.seconds * 1000);
    this.deselect(); // dismiss the scavenge popup + back to mouse — the job runs (scaffold + collect tag)
  }

  /** Cancel a running scavenge (owner, 2026-07-04: a CANCEL/warning button on the scavenge box):
   *  stop the job, send the crew home, drop the scaffold. The pile stays put and nothing was spent
   *  (scavenging costs only labour + time), so the box returns to its startable state. Re-select a
   *  scavenging pile to reach this. */
  cancelScavenge(): void {
    const o = this.selectedRubble();
    if (!o || o.work?.kind !== 'scavenge') return;
    const i = this.jobs.findIndex((j) => j.obj === o);
    if (i >= 0) {
      this.jobs[i]!.workers.forEach((w) => this.survivors.release(w)); // crew walks home, frees the idle pool
      this.jobs.splice(i, 1);
    }
    delete o.work;
    this.rebuildObjects(); // clear the scaffold overlay off the pile
    this.recomputePopulation();
    this.save();
    this.emitStats();
    this.emitScavenge(); // popup falls back to the SCAVENGE (startable) view
  }
  /** The selected building sprite (or null) — shared by upgrade/repair/damage. */
  private selectedBuilding(): (WorldObject & { kind: 'sprite'; type: BuildingType }) | null {
    if (!this.selected || 'road' in this.selected) return null;
    const o = this.selected.obj;
    return o.kind === 'sprite' && isBuildingType(o.type) ? (o as WorldObject & { kind: 'sprite'; type: BuildingType }) : null;
  }
  /** A producer's banked stock + time to full (18 s/unit into a 50 buffer; FULL stalls). */
  private millStock(o: WorldObject & { kind: 'sprite' }): { amount: number; msToFull: number } {
    const since = Date.now() - (o.prodAt ?? Date.now());
    const amount = Math.min(MILL_BUFFER, Math.floor(since / MILL_RATE_MS));
    return { amount, msToFull: Math.max(0, MILL_BUFFER * MILL_RATE_MS - since) };
  }
  /** HARVEST (info panel): bank the selected producer's stock. */
  harvestSelected(): void {
    const o = this.selectedBuilding();
    if (!o || !PRODUCERS[o.type]) return;
    this.harvestProducer(o);
    this.emitSelectedInfo(); // refresh the panel readout in place
  }
  /** Bank a producer's stock into its resource. The clock keeps fractional-unit progress — unless
   *  the buffer was FULL, where production had stalled and the excess is simply gone. */
  private harvestProducer(o: WorldObject & { kind: 'sprite' }): void {
    const res = PRODUCERS[o.type];
    if (!res || o.built === false || o.work) return;
    const { amount } = this.millStock(o);
    if (amount <= 0) return;
    this.resources[res] = this.bankRes(this.resources[res], amount);
    this.presentSpoils(o, { biological: 0, mineral: 0, mechanical: 0, [res]: amount }, {}, 'below');
    o.prodAt = amount >= MILL_BUFFER ? Date.now() : (o.prodAt ?? Date.now()) + amount * MILL_RATE_MS;
    this.emitStats();
    this.save();
  }
  /** Producers whose buffer sits at FULL — production stalled; they wear the collect ✓. */
  private fullMills(): (WorldObject & { kind: 'sprite' })[] {
    return this.objects.filter((o): o is WorldObject & { kind: 'sprite' } =>
      o.kind === 'sprite' && !!PRODUCERS[o.type] && o.built !== false && !o.work &&
      this.millStock(o).amount >= MILL_BUFFER);
  }
  /** Upgrade the selected building to its next tier (swaps sprite, refills health). */
  upgradeSelected(): void {
    const o = this.selectedBuilding();
    if (!o) return;
    const tier = o.tier ?? 1;
    if (tier >= maxTier(o.type) || this.hasJob(o)) return;
    if (tier === 0) {
      if (!this.requireIdle(REPAIR_COLONISTS)) return; // not enough free colonists → NEED MORE COLONISTS warning
      // tier-0 ruin → a colonist REPAIR job (workers walk over + progress bar; completes to tier 1)
      this.startJob('repair', o, REPAIR_COLONISTS, REPAIR_MS);
      this.deselect(); // close the panel + back to mouse; frees the camera framing
      this.focusOn(o); // glide the camera in to watch the colonists work
      return;
    }
    // tier ≥ 1 UPGRADE is a real JOB, same flow as a build (owner, 2026-07-03): the target tier's
    // colonist crew walks over, scaffold up, timer, blue ✓ — the tier lands on collect (finalizeJob).
    // The tier's catalog cost is paid up front.
    const next = tierDef(o.type, tier + 1);
    const missing = this.unmetTierRequires(next); // e.g. Spring of Life needs the Town Center
    if (missing.length) {
      this.onWarn?.({
        title: 'REQUIREMENTS NOT MET',
        message: `Upgrading to ${next.name} first needs: ${missing.join(', ')}.`,
        tip: 'Raise the prerequisite building, then upgrade.',
      });
      return;
    }
    if (next.cost && !this.canAfford(next.cost)) { // unaffordable → say so (a silent return reads as a dead button)
      const cost = next.cost;
      this.onWarn?.({
        title: 'NOT ENOUGH RESOURCES',
        message: `Upgrading to ${next.name} costs more than you currently hold.`,
        rows: (['biological', 'mineral', 'mechanical'] as const)
          .filter((r) => (cost[r] ?? 0) > 0)
          .map((r) => ({ icon: `/sprites/icons/icon-resource-${r}.png`, have: this.resources[r], need: cost[r]! })),
        tip: 'Scavenge rubble, collect from your mill, or raid a camp to gather more.',
      });
      return;
    }
    // salvage-part bill for this upgrade (owner, 2026-07-07: Town Center needs 10 sheet-metal /
    // 10 rope / 5 wood-plank on top of the resources). Spent up front with the cost.
    const parts = tierCompletionParts(o.type, tier + 1);
    if (Object.entries(parts).some(([id, need]) => (this.parts[id] ?? 0) < need)) {
      this.onWarn?.({
        title: 'NOT ENOUGH PARTS',
        message: `Upgrading to ${next.name} also needs salvage parts you don't have yet.`,
        rows: Object.entries(parts).map(([id, need]) => ({ icon: itemIconPath(id), have: this.parts[id] ?? 0, need })),
        tip: 'Scavenge rubble to recover more parts, then upgrade.',
      });
      return;
    }
    const crew = next.colonistsRequired ?? BUILD_COLONISTS;
    if (!this.requireIdle(crew)) return; // NEED MORE COLONISTS warning
    if (next.cost) this.spend(next.cost);
    for (const [id, need] of Object.entries(parts)) { const left = (this.parts[id] ?? 0) - need; if (left > 0) this.parts[id] = left; else delete this.parts[id]; }
    this.startJob('upgrade', o, crew, buildMs(this.nOf(o)));
    this.deselect(); // close the info panel + back to mouse
    this.focusOn(o); // glide in to watch the crew work
    this.checkScript();
  }
  /** Restore the selected building to full health. */
  repairSelected(): void {
    const o = this.selectedBuilding();
    if (!o) return;
    o.health = buildingMaxHealth(o.type, o.tier ?? 1);
    this.drawHealthBars();
    this.deselect(); // close the info panel + back to mouse
    this.save();
  }
  /** Damage the selected building; destroy it at ≤0 (test hook until combat exists). */
  damageSelected(amount: number): void {
    const o = this.selectedBuilding();
    if (!o) return;
    const hp = (o.health ?? buildingMaxHealth(o.type, o.tier ?? 1)) - amount;
    if (hp <= 0) {
      this.deleteSelected();
      return;
    }
    o.health = hp;
    this.drawHealthBars();
    this.selectAt(o.gx, o.gy);
    this.save();
  }

  /** Health bars over damaged buildings (full-health buildings stay clean). */
  private drawHealthBars(): void {
    const g = this.healthbars;
    g.clear();
    for (const o of this.objects) {
      if (o.kind !== 'sprite' || !isBuildingType(o.type)) continue;
      const tier = o.tier ?? 1;
      const max = buildingMaxHealth(o.type, tier);
      const hp = o.health ?? max;
      if (hp >= max) continue; // only show when damaged
      const n = this.nOf(o);
      const c = (n - 1) / 2;
      const cx = gridToScreen(o.gx + c, o.gy + c).x; // footprint-centre x
      const top = gridToScreen(o.gx, o.gy).y - HALF_H - 14; // just above the footprint's back corner
      const w = 26 + n * 8, hgt = 5, x = cx - w / 2;
      const frac = Math.max(0, hp / max);
      g.rect(x - 1, top - 1, w + 2, hgt + 2).fill({ color: 0x10_10_0c, alpha: 0.8 });
      g.rect(x, top, w, hgt).fill({ color: 0x4a_1d_1d });
      g.rect(x, top, w * frac, hgt).fill({ color: frac > 0.5 ? 0x6f_b0_4a : frac > 0.25 ? 0xd0_b0_4a : 0xd0_5a_4a });
    }
  }

  /** Recycle/remove the selected thing (info panel RECYCLE button / delete tool). Roads lift
   * instantly (they cost next to nothing); BUILDINGS tear down as a real JOB — colonist, scaffold,
   * timer, blue ✓, half-cost refund on collect (owner, 2026-07-03; game-state.md §Recycle). */
  deleteSelected(): void {
    if (!this.selected) return;
    if ('road' in this.selected) {
      this.roads.delete(this.selected.road);
      this.rebuildRoads();
      this.selected = null;
      this.drawSelection();
      this.onSelect?.(null);
      this.setTool('select');
      this.save();
      return;
    }
    const o = this.selected.obj;
    if (o.kind !== 'sprite') return;
    if (isBuildingType(o.type)) this.startRecycle(o);
    else this.removeObject(o); // non-building sprite (admin-placed scatter) — instant, no job
  }

  /** Start tearing a building down: 1 colonist walks over, scaffold up, HALF the build time, then
   * the blue ✓ — collecting refunds half the build cost and clears the site. An UN-built site
   * (construction still running/ready) cancels instantly with a FULL refund instead — nothing
   * stood yet. The OASIS well is unique and never recyclable. */
  private startRecycle(o: WorldObject & { kind: 'sprite' }): void {
    if (o.type === 'well') return; // the OASIS — the colony IS this well
    if (o.work?.kind === 'build') { // cancel a construction site: full refund, instant
      this.refundCost(o, 1);
      this.removeObject(o);
      return;
    }
    if (o.work) return; // repair/scavenge/recycle already running — one job at a time
    const crew = this.crewFor(o.type, o.tier ?? 1);
    if (!this.requireIdle(crew)) return; // needs the building's crew free, like any job
    this.startJob('recycle', o, crew, buildMs(this.nOf(o)) / 2); // tear-down = half the raise time
    this.clearSelection();
    this.setTool('select');
  }

  /** Instantly remove an object from the world (cancelled site / admin scatter — NOT the job path). */
  private removeObject(o: WorldObject): void {
    this.objects = this.objects.filter((x) => x !== o);
    this.rebuildOccupied();
    this.rebuildObjects();
    this.drawHealthBars();
    this.recomputePopulation();
    if (this.selected && 'obj' in this.selected && this.selected.obj === o) {
      this.selected = null;
      this.drawSelection();
      this.onSelect?.(null);
    }
    this.setTool('select');
    this.save();
  }

  /** Refund `frac` of a building's base cost, clamped to storage caps (recycle/cancel). */
  private refundCost(o: WorldObject & { kind: 'sprite' }, frac: number): { biological: number; mineral: number; mechanical: number } {
    const cost = isBuildingType(o.type) ? buildingCost(o.type) : {};
    const cap = this.storageCap();
    const give = (have: number, amount: number): number => Math.min(cap, have + Math.floor(amount * frac)) - have;
    const gBio = give(this.resources.biological, cost.biological ?? 0);
    const gMin = give(this.resources.mineral, cost.mineral ?? 0);
    const gMech = give(this.resources.mechanical, cost.mechanical ?? 0);
    this.resources.biological += gBio;
    this.resources.mineral += gMin;
    this.resources.mechanical += gMech;
    this.emitStats();
    return { biological: gBio, mineral: gMin, mechanical: gMech };
  }
  private clearSelection(): void {
    if (!this.selected) return;
    this.selected = null;
    this.drawSelection();
    this.onSelect?.(null);
    this.onScavenge?.(null);
    this.drawWaterRanges();
  }
  /** Public deselect (info-panel close button). */
  deselect(): void {
    this.clearSelection();
    this.setTool('select'); // closing the info panel always returns to the mouse / select tool
  }
  /** Outer diamond of an N×N footprint at (gx,gy) — one polygon around the whole thing. */
  private outline(gx: number, gy: number, n: number): number[] {
    const N = gridToScreen(gx, gy);
    const E = gridToScreen(gx + n - 1, gy);
    const S = gridToScreen(gx + n - 1, gy + n - 1);
    const W = gridToScreen(gx, gy + n - 1);
    return [N.x, N.y - HALF_H, E.x + HALF_W, E.y, S.x, S.y + HALF_H, W.x - HALF_W, W.y];
  }
  private drawSelection(): void {
    const g = this.selection;
    g.clear();
    if (!this.selected) return;
    const poly =
      'road' in this.selected
        ? this.outline(...(this.selected.road.split(',').map(Number) as [number, number]), 1)
        : this.outline(this.selected.obj.gx, this.selected.obj.gy, this.nOf(this.selected.obj));
    g.poly(poly).stroke({ width: 2.5, color: 0xf0_d6_8a, alpha: 0.95 });
  }

  // --- persistence ---
  private pushTimer: ReturnType<typeof setTimeout> | undefined;
  private save(): void {
    try {
      const data = { savedAt: Date.now(), objects: this.objects, roads: [...this.roads], resources: this.resources, parts: this.parts, neededParts: this.neededParts, xp: this.xp, levelSeen: this.levelSeen, colonists: this.colonistsCount, fighters: this.fighters, chapterIndex: this.chapterIndex, questIndex: this.questIndex, stepIndex: this.stepIndex, scavengedCount: this.scavengedCount, worldSeed: this.worldSeed, reputation: this.reputation, sites: this.sites };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      // debounce-push the durable copy (fire-and-forget; static hosting just fails silently)
      clearTimeout(this.pushTimer);
      this.pushTimer = setTimeout(() => {
        void fetch('/api/save', {
          method: 'PUT',
          credentials: 'include', // send the session cookie — the save is keyed on the authenticated user
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ savedAt: data.savedAt, data }),
        }).catch(() => { /* offline / static hosting — the cache still has it */ });
      }, SAVE_PUSH_DEBOUNCE_MS);
    } catch {
      /* storage unavailable — ignore */
    }
  }
  /** Boot-time restore: pull the server copy and keep whichever of (server, localStorage) is
   *  NEWER — the browser cache can vanish (profile wipes) or lag (another device). */
  private async syncSaveFromServer(): Promise<void> {
    try {
      const r = await fetch('/api/save', { credentials: 'include', signal: AbortSignal.timeout(3_000) });
      if (!r.ok) return; // 404 = no server save yet; anything else → trust the cache
      const remote = (await r.json()) as { savedAt: number; data: unknown };
      if (!remote || typeof remote.savedAt !== 'number' || !remote.data) return;
      let localAt = 0;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) localAt = (JSON.parse(raw) as { savedAt?: number }).savedAt ?? 0;
      } catch { /* unreadable cache loses */ }
      if (remote.savedAt > localAt) localStorage.setItem(STORAGE_KEY, JSON.stringify(remote.data));
    } catch {
      /* no server (static hosting) / timeout — cache-only, the old behaviour */
    }
  }
  private load(): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw) as {
        objects: WorldObject[];
        roads: (string | [string, string])[];
        resources?: Partial<Resources>;
        parts?: Record<string, number>;
        neededParts?: string[];
        xp?: number;
        levelSeen?: number;
        colonists?: number;
        fighters?: Partial<Record<FighterType, number>>;
        chapterIndex?: number;
        questIndex?: number;
        stepIndex?: number;
        scavengedCount?: number;
        worldSeed?: number;
        reputation?: number;
        sites?: RaidSiteInfo[];
      };
      // a sprite with an active job resumes (timing is wall-clock, so it kept running while away);
      // one without work loads complete. Jobs are re-attached in resumeJobs() once survivors exist.
      this.objects = (data.objects ?? []).map((o) => (o.kind === 'sprite' && !o.work ? { ...o, built: true } : o));
      // Invariant: the OASIS well is pre-placed (script step 0), unique, and never legitimately
      // absent. A loaded save without it is stale/corrupt (e.g. written by an older build before
      // the well existed in `objects`, while quest progress had already advanced past the place
      // step — which runScript() never replays on resume). Trusting it would lock the camp wellless
      // forever and re-persist the gap on every save. Discard the save → init re-seeds via loadDemo.
      if (!this.objects.some((o) => o.kind === 'sprite' && o.type === 'well')) {
        console.warn('[load] saved camp is missing its OASIS well — discarding stale save and re-seeding');
        return false;
      }
      this.roads.clear();
      // migrate: old saves stored [cellKey, axis] pairs; auto-tiled roads store just the cellKey
      for (const r of data.roads ?? []) this.roads.add(Array.isArray(r) ? r[0] : r);
      this.resources = { ...FRESH_RESOURCES, ...(data.resources ?? {}) };
      this.parts = data.parts ?? {};
      this.neededParts = data.neededParts ?? [];
      // canon renames (2026-07-03) — migrate old save keys forward once
      const PART_RENAMES: Record<string, string> = { 'ceramic-vase': 'earthen-pottery', spool: 'fishing-wire' };
      for (const [old, now] of Object.entries(PART_RENAMES)) {
        const qty = this.parts[old];
        if (qty) { this.parts[now] = (this.parts[now] ?? 0) + qty; delete this.parts[old]; }
      }
      this.neededParts = this.neededParts.map((id) => PART_RENAMES[id] ?? id);
      this.xp = data.xp ?? 0;
      // pre-levelSeen saves: treat the current level as already seen — no popup storm on migration.
      // CLAMP to the current curve level: a curve retune (e.g. the 2026-07-04 slowdown) can lower
      // the badge a save had already "seen" — levelSeen must never exceed the level actually held,
      // or the re-crossings would neither raise the screen nor pay their gold.
      this.levelSeen = Math.min(data.levelSeen ?? levelForXp(this.xp), levelForXp(this.xp));
      this.colonistsCount = Math.max(STARTING_COLONISTS, data.colonists ?? STARTING_COLONISTS);
      this.fighters = data.fighters ?? {};
      this.chapterIndex = data.chapterIndex ?? CAMPAIGN.length; // old save → treat the campaign as done
      this.questIndex = data.questIndex ?? 0;
      this.stepIndex = data.stepIndex ?? 0;
      this.scavengedCount = data.scavengedCount ?? 0;
      // older saves have no seed — roll one NOW and persist it (from then on it's frozen)
      this.worldSeed = data.worldSeed ?? IsoStage.rollWorldSeed();
      this.reputation = data.reputation ?? 0;
      // pre-sites saves (and an empty list — it can never legitimately be empty, razed sites persist
      // as tombstones) land on their existing world-seeded camps
      this.sites = data.sites?.length ? data.sites : this.defaultSites();
      // 2026-07-03 migration: the default camps used to sit OUTSIDE the region map's initial view
      // (nothing camp-related was ever visible without panning). A pristine pair at the old hexes
      // moves to the new in-view defaults; any save with kills/respawns keeps its history.
      if (this.sites.length === 2 && this.sites.every((s) => !s.destroyed) &&
          this.sites.some((s) => s.i === 2 && s.j === -1) && this.sites.some((s) => s.i === -2 && s.j === 2)) {
        this.sites = this.defaultSites();
      }
      if (data.worldSeed === undefined) this.save();
      // 2026-07-04 migration: producers moved from a 5:00 collect job to CONTINUOUS accrual
      // Legacy 'produce' jobs are stripped; every standing producer
      // gets an accrual clock starting now.
      for (const o of this.objects) {
        if (o.kind !== 'sprite' || !PRODUCERS[o.type]) continue;
        if ((o.work as { kind: string } | undefined)?.kind === 'produce') delete o.work;
        if (o.built !== false && !o.work && o.prodAt === undefined) o.prodAt = Date.now();
      }
      // 2026-07-03 migration: the fixed-seed scatter used to drop the 4×4 collapsed frame at (12,2),
      // overlapping the Town-Hall quest room — 12 colonists to clear vs the tutorial's 5 founders =
      // softlocked questline. New maps exclude heavy pieces from the room (scatterRubble bigBlocked);
      // saved maps move the frame 2 cells EAST (owner-prescribed: anchor 12,2 → 14,2), clearing any
      // 1×1 scatter under the destination. If something unmovable sits there, the frame is removed
      // instead — the questline outranks one cosmetic ruin.
      const inRoom = (o: WorldObject & { kind: 'sprite' }, n: number): boolean =>
        TOWNHALL_ROOM.some(([rx, ry]) => rx >= o.gx && rx < o.gx + n && ry >= o.gy && ry < o.gy + n);
      const frame = this.objects.find((o): o is WorldObject & { kind: 'sprite' } =>
        o.kind === 'sprite' && o.type === 'building-rubble-4x4' && !o.work && inRoom(o, 4));
      if (frame) {
        const dst = { gx: frame.gx + 2, gy: frame.gy };
        const hits = this.objects.filter((o) => o !== frame && o.kind === 'sprite' &&
          o.gx < dst.gx + 4 && o.gx + spriteN(o.type, o.tier) > dst.gx &&
          o.gy < dst.gy + 4 && o.gy + spriteN(o.type, o.tier) > dst.gy);
        const clearable = hits.every((o) => o.kind === 'sprite' && isRubble(o.type) && spriteN(o.type, o.tier) === 1 && !o.work);
        if (clearable && dst.gx + 4 <= GRID_COLS) {
          this.objects = this.objects.filter((o) => !hits.includes(o));
          frame.gx = dst.gx;
          frame.gy = dst.gy;
        } else {
          this.objects = this.objects.filter((o) => o !== frame);
        }
        this.save();
      }
      this.rebuildOccupied();
      this.rebuildObjects();
      this.rebuildRoads();
      this.runScript(); // resume the intro (refresh arrow/tracker/dialog for the current step)
      return true; // a saved layout exists (even if empty) — don't re-seed the demo over it
    } catch {
      return false;
    }
  }
  private loadDemo(): void {
    // The real game start: replay the intro script from step 0 (it places the Tier-0 OASIS well).
    this.jobs.length = 0;
    this.camTween = null;
    this.objects = [];
    this.roads.clear();
    this.occupied.clear();
    this.resources = { ...FRESH_RESOURCES };
    this.xp = 0;
    this.levelSeen = 0;
    this.pendingLevelUp = null;
    this.reputation = 0;
    this.sites = this.defaultSites();
    this.colonistsCount = STARTING_COLONISTS; // back to the 5 founders
    this.fighters = {};
    this.chapterIndex = 0;
    this.questIndex = 0;
    this.stepIndex = 0;
    this.rebuildRoads();
    this.runScript(); // places the well (quest 1, step 0), runs to the first dialog, saves + emits
    this.fillRubble(); // bury the rest of the map in rubble (the wasteland to dig out of)
  }

  /** Scatter the rubble field: clear of the well's build plaza, but right up to the landmarks. */
  private fillRubble(): void {
    // Hardcoded quest landmarks: exactly one each per map, dropped deterministically (no RNG — fair
    // for every player) BEFORE the random scatter. The car sits ~west, the church ~north of the well.
    this.objects.push({ kind: 'sprite', type: 'rubble-car-01', gx: CAR_CELL.gx, gy: CAR_CELL.gy });
    this.objects.push({ kind: 'sprite', type: 'rubble-church-01', gx: CHURCH_CELL.gx, gy: CHURCH_CELL.gy });
    this.objects.push({ kind: 'sprite', type: 'rubble-plane-01', gx: PLANE_CELL.gx, gy: PLANE_CELL.gy });
    // the north-east collapsed frame — authored at (14,2) (owner, 2026-07-03): the random scatter
    // used to drop it at (12,2), overlapping the Town-Hall quest room (its 12-colonist clear
    // softlocked the 5-founder tutorial). One frame is authored HERE, clear of the room; the
    // catalog scatters the other one randomly.
    this.objects.push({ kind: 'sprite', type: 'building-rubble-4x4', gx: 14, gy: 2 });
    const blocked = new Set<string>();
    // block each sprite's EXACT footprint only (no margin) → rubble may butt right up to the landmarks
    for (const o of this.objects) {
      if (o.kind !== 'sprite') continue;
      const n = spriteN(o.type, o.tier);
      for (let x = o.gx; x < o.gx + n; x++) for (let y = o.gy; y < o.gy + n; y++) blocked.add(this.key(x, y));
    }
    // keep the build plaza around the OASIS well clear: 5 rows out, radial from its centre. (Radial, so
    // the diagonal landmarks — car SW, church NW — sit just outside it, embedded in the rubble.)
    for (let gy = 0; gy < GRID_ROWS; gy++) for (let gx = 0; gx < GRID_COLS; gx++) {
      if (Math.hypot(gx - WELL_CX, gy - WELL_CY) <= WELL_CLEAR_R) blocked.add(this.key(gx, gy));
    }
    // THE SKYLINE — ruined 2×2 building shells crowd the horizon outside the clearing (rubble.md
    // §Skyline; same fixed seed as the scatter — every player's tutorial map is identical). Placed
    // before the 1×1 debris so it backfills around their claimed footprints.
    for (const s of generateSkyline(0x5b1a, GRID_COLS, GRID_ROWS, blocked, WELL_CX, WELL_CY, TOWN_SKYLINE_R, TOWN_SKYLINE_DENSITY)) {
      this.objects.push({ kind: 'sprite', type: s.type, gx: s.gx, gy: s.gy });
      for (let x = s.gx; x < s.gx + 2; x++) for (let y = s.gy; y < s.gy + 2; y++) blocked.add(this.key(x, y));
    }
    // the Town-Hall quest room may hold 1×1 debris (the tutorial's 5 founders can clear those) but
    // never a heavy multi-cell piece — a 4×4 frame overlapping it softlocked the questline
    const questZone = new Set(TOWNHALL_ROOM.map(([x, y]) => this.key(x, y)));
    this.objects.push(...scatterRubble(GRID_COLS, GRID_ROWS, blocked, undefined, questZone));
    // hand-placed rubble ringing the clearing (owner-marked). These sit inside the clear plaza that the
    // scatter skipped, so drop them now — varied + deterministic (seeded per cell, no RNG).
    const taken = new Set(this.objects.filter((o) => o.kind === 'sprite').map((o) => this.key(o.gx, o.gy)));
    const RUBBLE = ['rubble-01', 'rubble-02', 'rubble-03', 'rubble-04', 'rubble-05', 'rubble-07', 'rubble-08'];
    const MACHINERY = ['machinery-01', 'machinery-02', 'machinery-03', 'machinery-04'];
    const hash = (x: number, y: number, salt: number): number => {
      let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2246822519)) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    for (const [gx, gy] of FORCE_RUBBLE) {
      if (taken.has(this.key(gx, gy))) continue;
      const pool = hash(gx, gy, 7) < 0.1 ? MACHINERY : RUBBLE;
      this.objects.push({ kind: 'sprite', type: pool[Math.floor(hash(gx, gy, 31) * pool.length)]!, gx, gy });
    }
    this.rebuildOccupied();
    this.rebuildObjects();
    this.save();
  }
  /** Restart the opening (UI button). */
  resetDemo(): void {
    this.clearSelection();
    this.loadDemo();
  }
  /** Hard factory reset for testing: wipe the saved game and restart a fresh account from scratch. */
  wipeAll(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage unavailable — ignore */
    }
    this.clearSelection();
    this.loadDemo(); // resets buildings/roads, resources→seed, XP 0, quests→start; re-saves fresh
  }
  /** Empty the whole grid, intro skipped (UI button). */
  clearAll(): void {
    this.clearSelection();
    this.jobs.length = 0;
    this.camTween = null;
    this.objects = [];
    this.roads.clear();
    this.occupied.clear();
    this.resources = { ...FRESH_RESOURCES };
    this.xp = 0;
    this.levelSeen = 0;
    this.pendingLevelUp = null;
    this.colonistsCount = STARTING_COLONISTS;
    this.fighters = {};
    this.chapterIndex = CAMPAIGN.length; // campaign skipped → no well re-placed, no dialog
    this.questIndex = 0;
    this.stepIndex = 0;
    this.rebuildObjects();
    this.rebuildRoads();
    this.refreshArrow();
    this.save();
    this.emitQuest();
  }

  private rebuildRoads(): void {
    const idx = this.world.getChildIndex(this.roadLayer);
    this.world.removeChild(this.roadLayer);
    this.roadLayer.destroy({ children: true });
    this.roadLayer = buildRoadLayerMasked(this.roads, this.roadTex, this.roadTune);
    this.world.addChildAt(this.roadLayer, idx);
  }

  /** DEV: nudge the road set's placement on the grid — uniform scale + anchor (ax, ay in 0..1). */
  setRoadTune(p: Partial<{ scale: number; ax: number; ay: number }>): { scale: number; ax: number; ay: number } {
    Object.assign(this.roadTune, p);
    this.rebuildRoads();
    return { ...this.roadTune };
  }
  /** DEV: current road-tune state (for console tuning). */
  roadDebug(): { tune: { scale: number; ax: number; ay: number } } {
    return { tune: { ...this.roadTune } };
  }

  private rebuildObjects(): void {
    this.syncFog(); // a water-source change may have moved the fog lenses — re-bake the ground first
    // sweep ONLY the object sprites (OBJ_LABEL) — colonist sprites share this container for
    // occlusion (they interleave by zIndex) and must survive the rebuild
    for (const c of [...this.objectLayer.children]) {
      if (c.label === OBJ_LABEL) { this.objectLayer.removeChild(c); c.destroy({ children: true }); }
    }
    // decor rides in the same build so the painter's sort occludes correctly across the grid edge
    buildObjectLayer([...this.objects, ...this.cityDecor()], this.spriteTex, this.fog, this.objectLayer);
    this.rebuildGrime(); // dust stains follow the rubble set (scavenging a pile cleans the ground)
    this.recomputePopulation(); // building set changed → recount housing/colonists (no-op pre-init)
  }

  /** Rebuild the grime/dust stains from the current rubble set — a stamp under each pile; clustered
   *  piles merge into a contiguous dirty zone, cleared piles drop their stamp (GrimeLayer.ts). */
  private rebuildGrime(): void {
    if (!this.grimeTex) return;
    const cells = this.objects
      .filter((o): o is WorldObject & { kind: 'sprite' } => o.kind === 'sprite' && isRubble(o.type))
      .map((o) => ({ gx: o.gx, gy: o.gy, n: spriteN(o.type, o.tier) }));
    buildGrimeLayer(cells, this.grimeTex, this.fog, this.grimeLayer);
  }

  /** THE DEAD CITY — high-rise blocks filling the unbuildable fog surround past the play grid, so the
   *  world doesn't end at bare dirt (owner, 2026-07-03). Pure backdrop: derived here every rebuild
   *  (deterministic — fixed seed + the current in-grid footprints as `blocked`, so the street rule
   *  keeps a road off the real skyline), never saved, never in this.objects → unclickable,
   *  unscavengeable, invisible to occupancy/pathing. Only placements fully OUTSIDE the grid are kept —
   *  in-grid ground truth stays the saved objects. Old saves get the surround for free. */
  private cityDecor(): (WorldObject & { kind: 'sprite' })[] {
    const blocked = new Set<string>();
    for (const o of this.objects) {
      if (o.kind !== 'sprite') continue;
      const n = spriteN(o.type, o.tier);
      for (let x = o.gx; x < o.gx + n; x++) for (let y = o.gy; y < o.gy + n; y++) blocked.add(this.key(x, y));
    }
    const decor = generateSkyline(CITY_SEED, GRID_COLS, GRID_ROWS, blocked, WELL_CX, WELL_CY, TOWN_SKYLINE_R, TOWN_SKYLINE_DENSITY, 0, CITY_MARGIN)
      .filter((s) => s.gx >= GRID_COLS || s.gy >= GRID_ROWS || s.gx + 2 <= 0 || s.gy + 2 <= 0) // no cell in-grid
      .map((s) => ({ kind: 'sprite' as const, type: s.type, gx: s.gx, gy: s.gy }));
    // the floor: EVERY remaining out-of-grid cell carries debris — bare dirt out there reads as a
    // hole in the world ("leave no tile not covered"). ~10% machinery, the rest common rubble.
    const under = new Set<string>();
    for (const t of decor) for (let x = t.gx; x < t.gx + 2; x++) for (let y = t.gy; y < t.gy + 2; y++) under.add(this.key(x, y));
    for (let gy = -CITY_MARGIN; gy < GRID_ROWS + CITY_MARGIN; gy++) {
      for (let gx = -CITY_MARGIN; gx < GRID_COLS + CITY_MARGIN; gx++) {
        if (gx >= 0 && gx < GRID_COLS && gy >= 0 && gy < GRID_ROWS) continue;
        if (under.has(this.key(gx, gy))) continue;
        const pool = cellHash(gx, gy, 7) < 0.1 ? CITY_FLOOR_MACHINERY : CITY_FLOOR_RUBBLE;
        decor.push({ kind: 'sprite', type: pool[Math.floor(cellHash(gx, gy, 31) * pool.length)]!, gx, gy });
      }
    }
    return decor;
  }

  /** Rebuild the fogged ground + decal tints when the fog LENSES changed (a well repaired, an aux
   *  well raised or recycled) — the light visibly spreading is the reward for growing the water
   *  network. Buildings and rubble re-tint via the rebuildObjects that called us; units re-tint
   *  per-frame (this.fog reads the live lenses). No-op until init has the dirt texture, and whenever
   *  the lens set is unchanged. */
  private syncFog(): void {
    if (!this.dirtTex) return;
    const lenses = this.fogLenses();
    const sig = lenses.map((L) => `${L.cx},${L.cy},${L.r}`).join(';');
    if (sig === this.fogSig) return;
    this.fogSig = sig;
    this.lenses = lenses;
    const ground = buildGroundLayer(this.dirtTex, GRID_COLS, GRID_ROWS, FOG_MARGIN, FOG_BAND, FOG_INSET, lenses);
    if (this.groundLayer) {
      this.world.addChildAt(ground, this.world.getChildIndex(this.groundLayer));
      this.groundLayer.destroy({ children: true });
    } else {
      this.world.addChildAt(ground, 0); // first build — the ground is the bottom layer
    }
    this.groundLayer = ground;
    for (const c of this.decalLayer.removeChildren()) c.destroy({ children: true });
    this.decalLayer.addChild(buildDecalLayer(this.demoDecals(), this.decalTex, this.fog));
  }

  // --- camera / input ---
  private applyCamera(): void {
    this.world.position.set(this.cam.x, this.cam.y);
    this.world.scale.set(this.cam.zoom);
    if (this.selectedRubble()) this.emitScavenge(); // keep the scavenge popup glued to its rubble
    else if (this.selected) this.emitSelectedInfo(); // keep the info panel glued to its building
    if (this.jobs.length || this.readySig.includes('H')) this.emitReadyJobs(); // keep COLLECT/harvest ✓s glued to their buildings
  }
  /** Place the camera so grid cell (gx,gy) is at screen centre. */
  private centerOn(gx: number, gy: number): void {
    const p = gridToScreen(gx, gy);
    this.cam.x = this.app.screen.width / 2 - p.x * this.cam.zoom;
    this.cam.y = this.app.screen.height / 2 - p.y * this.cam.zoom;
    this.applyCamera();
  }

  /** Glide the camera to frame a building's footprint centre at a closer zoom (cinematic focus). */
  private focusOn(o: WorldObject & { kind: 'sprite' }, zoom = FOCUS_ZOOM, dur = 0.7): void {
    this.focusCell(o.gx, o.gy, spriteN(o.type, o.tier), zoom, dur);
  }
  /** Glide the camera to centre an N×N footprint at (gx,gy) at a closer zoom. */
  private focusCell(gx: number, gy: number, n: number, zoom = FOCUS_ZOOM, dur = 0.7): void {
    const c = (n - 1) / 2;
    const p = gridToScreen(gx + c, gy + c);
    this.camTween = {
      fx: this.cam.x, fy: this.cam.y, fz: this.cam.zoom,
      tx: this.app.screen.width / 2 - p.x * zoom, ty: this.app.screen.height / 2 - p.y * zoom, tz: zoom,
      t: 0, dur,
    };
  }
  /** Top-left cells where the current building tool could legally be placed (clear, in-bounds,
   * road-connected, under cap, affordable, not Town-Hall-gated). Used to auto-frame the lone spot. */
  private validPlacements(tool: Tool): { gx: number; gy: number }[] {
    const type = SPRITE_TOOL[tool];
    if (!type || !isBuildingType(type)) return [];
    if (this.atCap(type) || this.gatedByTownhall(type) || !this.canAfford(buildingCost(type))) return [];
    const n = FOOTPRINT[tool];
    const out: { gx: number; gy: number }[] = [];
    for (let gy = 0; gy < GRID_ROWS; gy++) for (let gx = 0; gx < GRID_COLS; gx++) {
      if (this.valid(gx, gy, n) && this.roadAdjacent(gx, gy, n) && this.withinWaterRange(gx, gy, n)) out.push({ gx, gy });
    }
    return out;
  }

  /** Ease the camera toward an active focus target; player pan/zoom cancels it (see bindInput). */
  private updateCamera(dt: number): void {
    const tw = this.camTween;
    if (!tw) return;
    tw.t += dt;
    const k = Math.min(1, tw.t / tw.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOutQuad
    this.cam.zoom = tw.fz + (tw.tz - tw.fz) * e;
    this.cam.x = tw.fx + (tw.tx - tw.fx) * e;
    this.cam.y = tw.fy + (tw.ty - tw.fy) * e;
    this.clampCamera();
    this.applyCamera();
    if (k >= 1) this.camTween = null;
  }
  /** Wall the camera per THE CAMERA RULESET (IsoCamera.ts — shared by every isometric screen). */
  private clampCamera(): void {
    clampCam(this.cam, this.app.screen.width, this.app.screen.height, GRID_COLS, GRID_ROWS);
  }
  private cellAt(clientX: number, clientY: number): { gx: number; gy: number } {
    const wx = (clientX - this.cam.x) / this.cam.zoom;
    const wy = (clientY - this.cam.y) / this.cam.zoom;
    const g = screenToGrid(wx, wy);
    return { gx: Math.round(g.gx), gy: Math.round(g.gy) };
  }
  private drawHighlight(): void {
    const g = this.highlight;
    g.clear();
    const h = this.hovered;
    if (!h) return;
    const diamond = (x: number, y: number): number[] => {
      const p = gridToScreen(x, y);
      return [p.x, p.y - HALF_H, p.x + HALF_W, p.y, p.x, p.y + HALF_H, p.x - HALF_W, p.y];
    };
    if (this.tool === 'select') {
      const obj = this.objectAt(h.gx, h.gy);
      const k = this.key(h.gx, h.gy);
      const poly = obj ? this.outline(obj.gx, obj.gy, this.nOf(obj)) : this.roads.has(k) ? this.outline(h.gx, h.gy, 1) : null;
      if (poly) g.poly(poly).fill({ color: 0xf0_d6_8a, alpha: 0.12 }).stroke({ width: 1.5, color: 0xf0_d6_8a, alpha: 0.6 });
      return;
    }
    if (this.tool === 'delete') {
      const k = this.key(h.gx, h.gy);
      const obj = this.objectAt(h.gx, h.gy);
      const has = this.roads.has(k) || !!obj;
      const poly = obj ? this.outline(obj.gx, obj.gy, this.nOf(obj)) : this.outline(h.gx, h.gy, 1);
      g.poly(poly)
        .fill({ color: 0xd0_4a_4a, alpha: has ? 0.3 : 0.08 })
        .stroke({ width: 2, color: 0xd0_4a_4a, alpha: has ? 0.95 : 0.4 });
      return;
    }
    // placement: ONE outline around the footprint (green=valid / red=blocked), with a deeper
    // red fill on the specific blocked cells so it's clear what's in the way.
    const n = FOOTPRINT[this.tool];
    const cells = this.footprint(h.gx, h.gy, n);
    const blocked = cells.filter(([x, y]) => !(this.inBounds(x, y) && !this.occupied.has(this.key(x, y)) && !this.roads.has(this.key(x, y))));
    const st = SPRITE_TOOL[this.tool];
    const capped = !!st && this.atCap(st); // can't place: already at this building's cap
    const broke = !!st && isBuildingType(st) && !this.canAfford(buildingCost(st)); // can't afford
    const gated = !!st && isBuildingType(st) && this.gatedByTownhall(st); // needs a Town Hall
    const unroaded = !!st && isBuildingType(st) && !this.roadAdjacent(h.gx, h.gy, n); // not touching a road
    const col = blocked.length === 0 && !capped && !broke && !gated && !unroaded ? 0x7a_d0_7a : 0xd0_6a_6a;
    g.poly(this.outline(h.gx, h.gy, n)).fill({ color: col, alpha: 0.16 }).stroke({ width: 2, color: col, alpha: 0.9 });
    for (const [x, y] of blocked) g.poly(diamond(x, y)).fill({ color: 0xd0_6a_6a, alpha: 0.35 });
  }

  private bindInput(): void {
    const c = this.app.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return; // only the left button pans/places; right/middle handled below
      this.camTween = null; // player takes control → stop any cinematic glide
      this.drag = { sx: e.clientX, sy: e.clientY, cx: this.cam.x, cy: this.cam.y };
      this.moved = false;
    });
    // right-click → back to the select cursor (cancel a build tool / close a popup); never show the OS menu
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.deselect();
    });
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('keydown', this.onKey);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!wheelZoom(this.cam, e)) return; // THE CAMERA RULESET: cursor-anchored, bounded
      this.camTween = null; // player zoom overrides any cinematic glide
      this.clampCamera();
      this.applyCamera();
    }, { passive: false });
  }

  destroy(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    this.app.destroy(true, { children: true });
  }
}

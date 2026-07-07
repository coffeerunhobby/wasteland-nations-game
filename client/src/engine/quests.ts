import type { BuildingType } from '@wn/shared';

/** Who delivers a line — drives the dialog name + portrait. */
export type Advisor = 'ashlen' | 'ethan' | 'ivan';
export interface AdvisorInfo {
  name: string;
  portrait: string | null; // still frame under /public (also the video's poster/fallback)
  video: string | null;    // ANIMATED portrait: alpha-keyed looping webm (tools/npc/alpha_key.py)
  lift: number;            // px to raise off the standard ankle-crop (each clip's bottom padding differs)
}
export const ADVISORS: Record<Advisor, AdvisorInfo> = {
  ashlen: { name: 'Ashlen Rose', portrait: '/npc/ashlen-rose.png', video: '/npc/ashlen-rose.webm', lift: 0 },
  ethan: { name: 'Ethan Tyler', portrait: '/npc/ethan-tyler.png', video: '/npc/ethan-tyler.webm', lift: 20 }, // his clip's crop hugs the soles — needs a taller stand than Ashlen
  // the third advisor (research intro) — his clip drifted (AI zoom); de-drifted via tools/npc/dedrift.py
  // before keying. Full-body crop with feet, like Ethan → same lift. No quest wires him yet.
  ivan: { name: 'Ivan Karloffski', portrait: '/npc/ivan-karloffski.png', video: '/npc/ivan-karloffski.webm', lift: 20 },
};

/** A quest's payout: XP plus resources. Gold is PREMIUM — only a chapter's FINAL quest may pay it
 *  (chapter endings, level-ups, and real-money are gold's only faucets; docs/MECHANICS/progression.md). */
export interface Reward {
  xp?: number;
  gold?: number;
  biological?: number;
  mineral?: number;
  mechanical?: number;
}

/** Where a guiding arrow points. */
export type ArrowTarget = { at: 'cell'; gx: number; gy: number } | { at: 'building'; type: BuildingType };

/** A condition an `await` step waits for. */
export type Trigger =
  | { until: 'wellRepaired' }
  | { until: 'built'; type: BuildingType }
  | { until: 'roomCleared'; cells: readonly (readonly [number, number])[] }; // all these cells free of rubble/road

/**
 * A quest is completed by walking its ordered STEPS (its "prerequisites" / sub-tasks):
 * - `place`     (instant) drop a building into the world (e.g. the starting Tier-0 well).
 * - `roads`     (instant) lay a cobblestone ring around a building's footprint (idempotent).
 * - `dialog`    (blocks)  advisor speech bubble; advances on OK. (A dialog-only quest = a beat the
 *                          player just acknowledges — used for mechanics not built yet, e.g. combat.)
 * - `arrow`     (instant) show the guide arrow over a target; stays until `hideArrow`.
 * - `hideArrow` (instant) remove the guide arrow.
 * - `await`     (blocks)  show the objective and wait for a game condition.
 * When the last step is done the quest is complete, its `reward` is granted, and the next quest begins.
 */
export type Step =
  | { kind: 'place'; type: BuildingType; tier: number; gx: number; gy: number }
  | { kind: 'roads'; around: BuildingType } // cobblestone ring around the named building's footprint
  | { kind: 'dialog'; advisor: Advisor; text: string }
  | { kind: 'arrow'; target: ArrowTarget }
  | { kind: 'hideArrow' }
  | { kind: 'uiArrow'; selector: string } // (instant) DOM guide arrow at a data-guide hook; stays until hideUiArrow
  | { kind: 'hideUiArrow' }
  | { kind: 'battle' } // fire the defensive raid (Axle's Raiders hit your town); waits until it's over
  | { kind: 'attackBattle'; objective: string; site?: 'axle' | 'staging' } // (blocks) waits for a WON raid (optionally on a specific camp kind)
  | { kind: 'await'; trigger: Trigger; objective: string };

export interface QuestDef {
  id: string;
  title: string;
  description: string; // the journal's right-page blurb
  reward: Reward;
  steps: Step[];
}
export interface ChapterDef {
  id: string;
  title: string;
  quests: QuestDef[];
  /** The CHAPTER COMPLETE screen: art + subtitle + a chapter reward — the ONLY
   *  place gold flows besides real money (progression.md). */
  end?: { title: string; subtitle: string; reward: Reward };
}

/** Centre of the 24×24 grid — where the starting well lands (4×4 footprint → cells 10..13). */
export const WELL_CELL = { gx: 10, gy: 10 } as const;

/** The Town Hall's 4×4 footprint, directly NORTH of the well (gx 10..13, gy 5..8). The tutorial makes
 *  the player scavenge this clear of rubble before raising the hall (blue arrows point at any still-blocked tile). */
export const TOWNHALL_ROOM: readonly (readonly [number, number])[] = [
  [10, 5], [11, 5], [12, 5], [13, 5],
  [10, 6], [11, 6], [12, 6], [13, 6],
  [10, 7], [11, 7], [12, 7], [13, 7],
  [10, 8], [11, 8], [12, 8], [13, 8],
];

/** The campaign: chapters → quests → steps. Edit freely. */
export const CAMPAIGN: ChapterDef[] = [
  {
    id: 'ch1',
    title: 'Establishing a Colony',
    quests: [
      {
        id: 'repair-well',
        title: 'Repair the Well',
        description: 'Select the ruined OASIS well and restore it. A working well is the oasis the colony grows around.',
        reward: { xp: 40, biological: 55, mineral: 55, mechanical: 55 },
        steps: [
          { kind: 'place', type: 'well', tier: 0, gx: WELL_CELL.gx, gy: WELL_CELL.gy },
          { kind: 'dialog', advisor: 'ashlen', text: "Now that we've found this well, we'll need it running before anything else can live here. Select the well and repair it." },
          { kind: 'arrow', target: { at: 'building', type: 'well' } },
          { kind: 'await', trigger: { until: 'wellRepaired' }, objective: 'Repair the OASIS well' },
          { kind: 'hideArrow' },
          { kind: 'roads', around: 'well' }, // cobblestone ring appears around the restored well
        ],
      },
      {
        id: 'build-tower',
        title: 'Build a Stone Tower',
        description: 'Raise a tower to watch over the colony — the wasteland is not kind to the undefended.',
        reward: { xp: 30, mechanical: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ethan', text: 'We need eyes and guns. Build a Stone Tower to defend the colony.' },
          { kind: 'await', trigger: { until: 'built', type: 'tower' }, objective: 'Build a Stone Tower' },
        ],
      },
      {
        id: 'defend-well',
        title: 'Defend the Well',
        description: 'Raiders are coming for the water. Hold them off — keep the OASIS well standing.',
        reward: { xp: 30 },
        steps: [
          { kind: 'dialog', advisor: 'ethan', text: "Raiders are testing us — they want the water. Get to the walls, they're hitting the well!" },
          { kind: 'battle' }, // Axle's Raiders storm your actual town; your tower defends. Hold the well.
        ],
      },
      {
        id: 'attack-raiders',
        title: "Attack Axle's Raiders",
        description: "Take the fight to Axle's Raiders out in the wasteland. Win, and the colony breathes easier.",
        reward: { xp: 40 },
        steps: [
          // Ethan's line + the blue arrow walks the player through
          // the map to the camp; the in-battle guidance is the BattleTutorial director's script.
          { kind: 'dialog', advisor: 'ethan', text: "The wasteland is filled with enemies. Click the Map icon in the lower right, select Axle's Raiders, and click Attack." },
          // one selector, two moments: the axle card only exists while the map is open, so the arrow
          // sits on the globe until then (querySelector takes the first PRESENT match)
          { kind: 'uiArrow', selector: '[data-guide="attack-axle"], [data-guide="map-globe"]' },
          { kind: 'attackBattle', objective: "Attack Axle's Raiders", site: 'axle' },
          { kind: 'hideUiArrow' },
        ],
      },
      {
        id: 'scavenge-rubble',
        title: 'Scavenge Rubble',
        description: 'Tear apart the wreckage for parts — and clear ground for the Town Hall.',
        reward: { xp: 30 },
        steps: [
          { kind: 'dialog', advisor: 'ashlen', text: "Before we raise a Town Hall we need room for it. Clear the wreckage north of the well — scavenge each pile the arrows point at for parts." },
          { kind: 'await', trigger: { until: 'roomCleared', cells: TOWNHALL_ROOM }, objective: 'Scavenge the rubble north of the well' },
        ],
      },
      {
        id: 'build-townhall',
        title: 'Build a Town Hall',
        description: 'The Town Hall is the heart of the colony and a roof for your first colonists.',
        reward: { xp: 50, biological: 25, mineral: 25, mechanical: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ashlen', text: "Good — that's room enough. Now raise a Town Hall on the cleared ground — the heart of the colony." },
          { kind: 'await', trigger: { until: 'built', type: 'townhall' }, objective: 'Build a Town Hall' },
        ],
      },
      {
        id: 'build-farm',
        title: 'Build a Farm',
        description: 'Hungry colonists do no work. Build a Small Farm to feed them.',
        reward: { xp: 40, biological: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ashlen', text: 'A colony needs food. Build a Small Farm.' },
          { kind: 'await', trigger: { until: 'built', type: 'farm' }, objective: 'Build a Small Farm' },
        ],
      },
      {
        id: 'build-house',
        title: 'Build a House',
        description: 'More survivors need shelter. Build a Simple Dwelling.',
        reward: { xp: 100, gold: 5, biological: 25, mineral: 25, mechanical: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ashlen', text: 'People keep arriving. Build a Simple Dwelling to house them.' },
          { kind: 'await', trigger: { until: 'built', type: 'dwelling' }, objective: 'Build a Simple Dwelling' },
        ],
      },
      {
        // the canonical 9th chapter-1 quest — also the tutorial's introduction
        // to COMPLETION PARTS: finishing the Auxiliary Well takes 1 Car Battery (the blue-✓ bill).
        id: 'build-auxwell',
        title: 'Build an Auxiliary Well',
        description: 'Push the water lines outward. An Auxiliary Well extends where you can build — finishing it takes a salvaged Car Battery.',
        reward: { xp: 60, mineral: 25, mechanical: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ashlen', text: "The colony can only grow where water reaches. Build an Auxiliary Well to push the lines outward — you'll need a Car Battery from the rubble to finish it." },
          { kind: 'await', trigger: { until: 'built', type: 'auxwell' }, objective: 'Build an Auxiliary Well' },
        ],
      },
      {
        // the canonical 10th chapter-1 quest — Ethan's exact line
        id: 'build-martial',
        title: 'Build a Martial Hall',
        description: 'A colony that cannot fight will not keep what it builds. Raise a Martial Hall to train fighters.',
        reward: { xp: 60, mineral: 25 },
        steps: [
          { kind: 'dialog', advisor: 'ethan', text: 'We need to build a Martial Hall to train units. Click on the store and build a Martial Hall.' },
          { kind: 'await', trigger: { until: 'built', type: 'martial' }, objective: 'Build a Martial Hall' },
        ],
      },
      {
        id: 'attack-staging',
        title: 'Attack Raider Staging',
        description: "A second raider camp supplies Axle's warband. Wipe it out and the chapter is won.",
        reward: { xp: 50 },
        steps: [
          // Ethan's exact line; the arrow walks the map like the first raid
          { kind: 'dialog', advisor: 'ethan', text: 'We need to destroy the nearby Raider Camp. Click on the map, click on Raider Staging, and attack it!' },
          { kind: 'uiArrow', selector: '[data-guide="attack-staging"], [data-guide="map-globe"]' },
          { kind: 'attackBattle', objective: 'Attack Raider Staging', site: 'staging' },
          { kind: 'hideUiArrow' },
        ],
      },
    ],
    end: {
      title: 'CHAPTER I COMPLETE!',
      subtitle: "Victory! We're safe... for now.",
      reward: { biological: 100, mineral: 100, mechanical: 100, gold: 10 }, // the screen's reward row
    },
  },
  {
    id: 'ch2',
    title: 'Chapter II', // "Upgrade your colony, find the source of the raider threat…"
    quests: [
      {
        id: 'build-radio',
        title: 'Build a Radio Transmitter',
        description: 'Reach beyond the walls — other colonies survive out there, and a transmitter finds them.',
        reward: { xp: 60, mechanical: 25 },
        steps: [
          // Ashlen's exact line
          { kind: 'dialog', advisor: 'ashlen', text: 'If we build a radio transmitter we can contact other colonies in the wasteland.' },
          { kind: 'await', trigger: { until: 'built', type: 'radio' }, objective: 'Build a Radio Transmitter' },
        ],
      },
    ],
  },
];

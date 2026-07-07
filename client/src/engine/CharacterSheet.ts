import { Assets, Rectangle, Texture } from 'pixi.js';

/**
 * 8-direction isometric character sheet (Bellanger/FLARE layout): a grid of 128px cells,
 * 8 rows × 32 columns. Each ROW is one facing; the 32 columns are all stances concatenated.
 *
 * Rows are in SCREEN-OCTANT order — verified against the idle frames:
 *   0=E  1=SE  2=S  3=SW  4=W  5=NW  6=N  7=NE
 * so a screen-space movement octant (see Unit) maps straight to a row with no lookup table.
 *
 * NOTE: placeholder art only (CC-BY 3.0, Clint Bellanger) — a fantasy hero used to prove the
 * 8-way smooth-walk rig. Final wasteland unit art replaces it (units/).
 */
export const CELL = 128;
export const DIRECTIONS = 8;

export interface StanceDef {
  /** first column of this stance on the 32-col sheet */ start: number;
  /** number of frames */ count: number;
  /** AnimatedSprite.animationSpeed */ speed: number;
}

// Column layout of the source sheet: idle 0-3, run 4-11, work 12-17, attack 18-23, death 24-29.
export const STANCES = {
  idle: { start: 0, count: 4, speed: 0.07 },
  run: { start: 4, count: 8, speed: 0.2 },
  work: { start: 12, count: 6, speed: 0.12 }, // colonists kneel-working at a job site (Survivors)
  attack: { start: 18, count: 6, speed: 0.22 }, // scouts melee-attacking a building in a raid (BattleStage)
  death: { start: 24, count: 6, speed: 0.16 }, // one-shot collapse when a unit dies (play once, hold last frame)
} satisfies Record<string, StanceDef>;
export type StanceName = keyof typeof STANCES;

export interface CharacterSheet {
  base: Texture;
  /** frames[stance][dir] -> ordered frame textures */
  frames: Record<StanceName, Texture[][]>;
}

/** Slice a grid sheet into per-stance, per-direction frame arrays (no atlas JSON needed). */
export async function loadCharacterSheet(url: string): Promise<CharacterSheet> {
  const base = await Assets.load<Texture>(url);
  base.source.scaleMode = 'nearest';
  const frames = {} as Record<StanceName, Texture[][]>;
  for (const name of Object.keys(STANCES) as StanceName[]) {
    const { start, count } = STANCES[name];
    const perDir: Texture[][] = [];
    for (let dir = 0; dir < DIRECTIONS; dir++) {
      const arr: Texture[] = [];
      for (let c = 0; c < count; c++) {
        const frame = new Rectangle((start + c) * CELL, dir * CELL, CELL, CELL);
        arr.push(new Texture({ source: base.source, frame }));
      }
      perDir.push(arr);
    }
    frames[name] = perDir;
  }
  return { base, frames };
}

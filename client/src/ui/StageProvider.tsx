import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { GameCanvas } from './GameCanvas';
import type { IsoStage, QuestView } from '../engine/IsoStage';

/** Zero-value stat block shown until the engine pushes real numbers. */
export const ZERO_STATS = { colonists: 0, idle: 0, fighters: 0, defense: 10, xp: 0, reputation: 0, cap: 0, housing: 0, food: 0, water: 0, gold: 0, biological: 0, mineral: 0, mechanical: 0, parts: {} as Record<string, number>, needed: [] as string[] };
export const NO_QUEST: QuestView = { chapterTitle: null, objective: null, dialog: null, journal: null, buildHint: null, buildPhase: null, battle: false, attack: false, uiArrow: null, attackSite: null, chapterEnd: null, levelUp: null };

export interface StageContextValue {
  /** The live simulation stage, or null until GameCanvas boots the engine. */
  stage: IsoStage | null;
  /** Resource/population HUD stream (engine → React). */
  stats: typeof ZERO_STATS;
  /** Active-quest view stream (tracker, dialog, build-guide, battle flag). */
  quest: QuestView;
}

const StageContext = createContext<StageContextValue | null>(null);

/**
 * The always-shared substrate every feature reads: the live IsoStage plus its `stats`/`quest` streams.
 * Owns GameCanvas so exactly ONE place bootstraps the engine. Feature shells consume it via {@link useStage}
 * and never prop-drill the stage. Domain-specific streams (selection, jobs, warnings, marks…) are NOT here —
 * they stay with the shell that owns them, wired against `stage` after it exists (see App's callback effect).
 */
export function StageProvider({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<IsoStage | null>(null);
  const [stats, setStats] = useState(ZERO_STATS);
  const [quest, setQuest] = useState<QuestView>(NO_QUEST);
  return (
    <>
      <GameCanvas
        onReady={(s) => {
          s.onStats = setStats;
          s.onQuest = setQuest;
          s.emitStats(); // init ran before callbacks were wired — push current state now
          s.emitQuest();
          setStage(s);
        }}
      />
      <StageContext.Provider value={{ stage, stats, quest }}>{children}</StageContext.Provider>
    </>
  );
}

/** Read the shared stage/stats/quest. Throws if used outside <StageProvider>. */
export function useStage(): StageContextValue {
  const v = useContext(StageContext);
  if (!v) throw new Error('useStage() must be used inside <StageProvider>');
  return v;
}

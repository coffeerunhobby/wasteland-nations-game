import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { makeRaiderBase, makeStagingCamp } from '@wn/shared';

import { BattleScreen } from './BattleScreen';
import { useStage } from './StageProvider';
import type { BattleBase, BattleCommand, BattleResult } from '../engine/BattleStage';

// Axle's Raiders assault: two Scout squads from the southern edge (the well sits at 10,10). Scripted
// command log the defensive raid replays against the player's own town snapshot (combat.md §10/§12).
const AXLE_WAVES: readonly BattleCommand[] = [
  { tick: 20, side: 'atk', unitIds: [1, 2, 3, 4, 5], gx: 18, gy: 23 },   // 1.0s — east flank
  { tick: 90, side: 'atk', unitIds: [6, 7, 8, 9, 10], gx: 8, gy: 23 },   // 4.5s — centre-south push
];

interface CombatContextValue {
  /** Open an offensive raid (CommandPanel's Combat tab / RegionMap's Attack). The site id picks the
   *  camp from the persisted world sites; omitted = the first alive site. */
  startRaid: (siteId?: number) => void;
  /** A raid/defend replay is on screen — the town HUD + build guides hide behind it. */
  isBattleOpen: boolean;
}
const CombatContext = createContext<CombatContextValue | null>(null);

/** Read combat actions/state. Throws if used outside <CombatShell>. */
export function useCombat(): CombatContextValue {
  const v = useContext(CombatContext);
  if (!v) throw new Error('useCombat() must be used inside <CombatShell>');
  return v;
}

/**
 * Owns the battle screen end-to-end: the offensive raid, the defensive replay ("Raiders are testing us",
 * auto-opened when the defend-well quest reaches its 'battle' step), and the results/close/salvage flow.
 * Renders `<BattleScreen>` above its children and exposes `startRaid()` + `isBattleOpen` via useCombat(),
 * so CommandPanel and RegionMap trigger a raid — and the HUD hides during one — without any App wiring.
 */
export function CombatShell({ children }: { children: ReactNode }) {
  const { stage, stats, quest } = useStage();
  const [battle, setBattle] = useState<'raid' | 'defend' | null>(null);
  const [raidSiteId, setRaidSiteId] = useState<number | undefined>(undefined);
  const [raidBaseData, setRaidBaseData] = useState<BattleBase | null>(null); // the SITE's camp, fetched
  // the raided site's persisted record (id → kind + per-site seed + name); default = first alive
  const site = battle === 'raid' && stage
    ? (raidSiteId !== undefined ? stage.siteById(raidSiteId) : stage.getSites()[0])
    : undefined;

  // The camp comes FROM THE SERVER (SQLite world_bases — the frozen artifact of record), keyed by
  // the SITE's own seed. On a static deploy / server outage, the same pure @wn/shared generator
  // runs locally: identical artifact by construction, so offline play and S3 hosting keep working.
  useEffect(() => {
    if (battle !== 'raid' || !stage || !site) return;
    let dead = false;
    setRaidBaseData(null);
    const local = () => (site.kind === 'staging' ? makeStagingCamp(site.seed) : makeRaiderBase(site.seed));
    void (async () => {
      try {
        const r = await fetch(`/api/world/${site.seed}/base/${site.kind}`);
        if (!r.ok) throw new Error(String(r.status));
        const b = (await r.json()) as BattleBase;
        if (!dead) setRaidBaseData(b);
      } catch {
        if (!dead) setRaidBaseData(local());
      }
    })();
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- site is derived; its id/seed are the identity
  }, [battle, site?.id, site?.seed, stage]);
  const [defenseBase, setDefenseBase] = useState<BattleBase | null>(null);
  const [battleResult, setBattleResult] = useState<BattleResult | null>(null); // set when the raid resolves (null = bailed early)

  // The 'defend-well' quest reaches its 'battle' step → snapshot the live town and open the defensive
  // raid (Axle's Raiders storm the player's exact base). Captured once, when the step becomes active.
  useEffect(() => {
    if (quest.battle && battle === null && stage) {
      setDefenseBase(stage.battleSnapshot());
      setBattle('defend');
    }
  }, [quest.battle, battle, stage]);

  const closeBattle = (result?: BattleResult) => {
    // Closing the replay (✕, home, or the results "Go Home") advances past the 'battle' step so the window
    // stays closed — it's a past event, not a live fight to retry. Closing an unresolved replay fast-forwards
    // the deterministic sim (BattleScreen.handleClose) so the true loot is still banked. finishBattleStep
    // no-ops on a re-watch.
    if (battle === 'defend') stage?.finishBattleStep(result ?? battleResult ?? undefined);
    setBattle(null);
    setDefenseBase(null);
    setBattleResult(null);
  };
  const startRaid = (siteId?: number) => {
    // every camp razed and still rebuilding → nothing to raid; say so instead of a stuck screen
    if (stage && stage.getSites().length === 0) {
      stage.onWarn?.({
        title: 'NO RAIDER CAMPS',
        message: 'Every known camp lies in ruins. The raiders are rebuilding.',
        tip: 'Check the region map later — a new camp rises when they finish.',
      });
      return;
    }
    setRaidSiteId(siteId); setBattle('raid');
  };

  return (
    <CombatContext.Provider value={{ startRaid, isBattleOpen: battle !== null }}>
      {children}
      {/* offensive raid: spoils bank ONCE at close, with the player's parts pick from the victory
          screen (one per survivor; pre-filled needed-first). Bailing before it resolves banks nothing. */}
      {battle === 'raid' && (!stage || raidBaseData) && (
        <BattleScreen
          {...(stage && raidBaseData ? { raidBase: raidBaseData } : {})} // the SITE's frozen camp (server of record; local fallback)
          title={`Raid — ${site?.name ?? 'Raider Camp'}`}
          needed={stats.needed}
          tutorial={quest.attack && quest.attackSite === 'axle' && site?.kind === 'axle'} // the guided FIRST raid only
          onClose={(r) => { if (r) { stage?.creditBattleSpoils(r, site?.id); stage?.finishAttackStep(r, site?.kind); } closeBattle(r); }}
        />
      )}
      {battle === 'defend' && defenseBase && <BattleScreen defense={defenseBase} waves={AXLE_WAVES} onClose={closeBattle} onResolved={setBattleResult} initialPan={{ gx: 12, gy: 18 }} />}
    </CombatContext.Provider>
  );
}

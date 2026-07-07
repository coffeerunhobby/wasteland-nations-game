import { useEffect, useRef, useState } from 'react';
import { ITEMS, itemIconPath } from '@wn/shared';
import { BattleStage, DEMO_RAIDER_BASE, DEMO_PLAYER_BASE } from '../engine/BattleStage';
import type { BattleResult, BattleBase, BattleCommand, HoverTargetView, SquadView } from '../engine/BattleStage';
import { BattleTutorial } from '../engine/BattleTutorial';
import type { BattleTutorialView } from '../engine/BattleTutorial';
import { CloseButton } from './CloseButton';
import { BattleResults } from './BattleResults';
import { QuestDialog } from './QuestDialog';
import { GuideArrow } from './GuideArrow';
import { RepBar } from './RepBar';

// dev: `?base=player` raids a sample player colony instead of the raider camp (proves PvP rendering).
const RAID_BASE_OVERRIDE = new URLSearchParams(window.location.search).get('base') === 'player' ? DEMO_PLAYER_BASE : undefined;
const START_POOL = 10; // your 10 starting Scouts (combat.md §12)

// ONE battle app for the page lifetime, reused across open/close. We deliberately never destroy it
// during play: tearing down a 2nd WebGL app corrupts the always-mounted town renderer in Pixi v8
// (black screen on "back to town"). See BattleStage.close()/reopen().
let sharedStage: BattleStage | null = null;

const fmtClock = (s: number): string => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
};

/** Full-screen raid view (opened from the command panel's Combat tab). Mounts its own iso scene and
 * runs a LIVE raid: you stage Scouts with the deploy card and click the field to drop them. No
 * bottom-right HUD here (useless in battle — owner, 2026-07-03): bail via the top-right ✕. */
export function BattleScreen({ onClose, onResolved, defense, raidBase, waves, initialPan, needed, title, tutorial }: { onClose: (result?: BattleResult) => void; onResolved?: (result: BattleResult) => void; defense?: BattleBase; raidBase?: BattleBase; waves?: readonly BattleCommand[]; initialPan?: { gx: number; gy: number }; needed?: readonly string[]; title?: string; tutorial?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const stageRef = useRef<BattleStage | null>(null);
  const isDefend = !!defense; // defensive raid: raiders hit your snapshotted town; you watch your tower hold
  const [secs, setSecs] = useState(5 * 60);
  const [rep, setRep] = useState(0);
  const [staged, setStaged] = useState(0);
  const [pool, setPool] = useState(START_POOL);
  const [result, setResult] = useState<BattleResult | null>(null);
  const [hover, setHover] = useState<HoverTargetView | null>(null);
  const [squads, setSquads] = useState<SquadView[]>([]);
  const [tut, setTut] = useState<BattleTutorialView | null>(null); // the director's current bubble/arrow
  const tutRef = useRef<BattleTutorial | null>(null);
  // Closing the replay: if it's a defence still running (you closed early), fast-forward the deterministic
  // sim to its true end and hand that result up — the raid happened in the past, so you still get the loot.
  // A raid's "Go Home" passes the player's PARTS PICK (one per survivor) — it overrides the sim's default
  // haul; closing any other way keeps the default (destruction order).
  const handleClose = (chosen?: Record<string, number>) => {
    // a LIVE engaged raid never exits via ✕ — it ENDS THE ATTACK where it stands (rep decides the
    // verdict) and shows the status panel; Go Home on that panel is the exit (owner, 2026-07-03)
    if (!isDefend && !result && stageRef.current?.hasEngaged()) { stageRef.current.endAttack(); return; }
    const r = result ?? (isDefend ? stageRef.current?.forceResolve() ?? undefined : undefined);
    onClose(r ? (chosen ? { ...r, lootItems: chosen } : r) : undefined);
  };
  const closeRef = useRef(handleClose);
  closeRef.current = handleClose; // keep the Escape handler pointed at the latest close (result may have arrived)
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const base = defense ?? RAID_BASE_OVERRIDE ?? raidBase ?? DEMO_RAIDER_BASE; // dev override → world-seeded camp → seed-0 reference
    let disposed = false;
    void (async () => {
      if (!sharedStage) {
        sharedStage = new BattleStage();
        await sharedStage.init(el, base);
      } else {
        sharedStage.reopen(el, base);
      }
      if (disposed) { sharedStage.close(); return; }
      const s = sharedStage;
      s.onTime = setSecs;
      s.onRep = setRep;
      s.onResult = (r) => { setResult(r); onResolved?.(r); }; // the raid finished → App banks the salvage once + advances
      s.onDeploy = (st, pl) => { setStaged(st); setPool(pl); };
      s.onHoverTarget = setHover;
      s.onSquads = setSquads;
      if (isDefend) s.play(waves ?? []); // scripted raider waves — the player watches their base defend
      else s.startLive(START_POOL);
      if (initialPan) s.panTo(initialPan.gx, initialPan.gy); // optional one-shot establishing pan (tutorial)
      stageRef.current = s;
      if (tutorial && !isDefend) { // the campaign's guided first raid — the director owns the beats
        const t = new BattleTutorial(s);
        tutRef.current = t;
        t.onView = setTut;
        t.start();
      }
    })();
    return () => { disposed = true; tutRef.current?.dispose(); tutRef.current = null; sharedStage?.close(); stageRef.current = null; };
  }, []);

  // Escape: 1st press cancels a staged squad (exit deploy/"mouse" mode → select/pan); else exit the raid.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (stageRef.current?.hasStaged()) stageRef.current.clearStaged();
      else closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="battle-overlay">
      <div className="battle-top">
        <span className="battle-title">{isDefend ? 'Defend — Home Base' : title ?? 'Raid — Raider Camp'}</span>
        <span className="battle-clock">{fmtClock(secs)}</span>
        <RepBar rep={rep} /> {/* the art gauge; battleRep is already viewer-perspective in both modes */}
        {!result && <CloseButton onClose={handleClose} />}
      </div>
      <div className="battle-canvas" ref={host} />

      {!result && !isDefend && (
        <div className="deploy-card">
          <div className="deploy-head">
            <span className="deploy-name">SCOUTS</span>
            <span className="deploy-count">{pool}</span>
          </div>
          <div className="deploy-staged">{staged > 0 ? `${staged} ready — click the field` : 'staged 0'}</div>
          <div className="deploy-btns">
            <button onClick={() => stageRef.current?.stage(1)} disabled={pool === 0}>+1</button>
            <button onClick={() => stageRef.current?.stage(-1)} disabled={staged === 0}>−1</button>
            <button className="deploy-max" data-guide="deploy-max" onClick={() => stageRef.current?.stageMax()} disabled={pool === 0}>+ MAX</button>
          </div>
        </div>
      )}

      {/* SQUAD BAR: six slots along the bottom, always visible in a live raid. Deploy
          order = slot order; the first squad auto-selects; a squad HOLDS until you select its slot
          and click an enemy building. Empty slots are dim placeholders, dead squads grey out. */}
      {!result && !isDefend && (
        <div className="squad-slots">
          {Array.from({ length: Math.max(6, squads.length) }, (_, i) => {
            const q = squads[i];
            return q ? (
              <button
                key={i}
                className={`squad-slot${q.selected ? ' sel' : ''}${q.alive === 0 ? ' dead' : ''}`}
                disabled={q.alive === 0}
                title={q.alive === 0 ? `Squad ${i + 1} — lost` : `Squad ${i + 1} — ${q.alive} Scouts. Click, then click a target.`}
                onClick={() => stageRef.current?.selectSquad(q.id)}
              >
                <b>{i + 1}</b>
                <em>×{q.alive}</em>
              </button>
            ) : (
              <span key={i} className="squad-slot empty" title="Empty slot — stage Scouts and click the field to deploy a squad">
                <b>{i + 1}</b>
              </span>
            );
          })}
        </div>
      )}

      {/* hover target infobox (the canonical attack-mode tooltip): name · Tier · Dropped Parts */}
      {!result && hover && (
        <div className="target-info" style={{ left: hover.x + 16, top: hover.y + 14 }}>
          <div className="target-info-name">{hover.name}</div>
          <div className="target-info-tier">Tier: {hover.tier}</div>
          {Object.keys(hover.drops).length > 0 && (
            <>
              <div className="target-info-label">Dropped Parts:</div>
              <div className="target-info-parts">
                {Object.entries(hover.drops).map(([id, n]) => (
                  <span className="target-part" key={id} title={ITEMS[id]?.name ?? id}>
                    {ITEMS[id]?.hasIcon ? <img src={itemIconPath(id)} alt={ITEMS[id]!.name} /> : <span aria-hidden>📦</span>}
                    {n > 1 && <em>×{n}</em>}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {/* the tutorial director's bubble (Ethan) + DOM arrow — sequencing lives in BattleTutorial */}
      {!result && tut?.bubble && <QuestDialog dialog={tut.bubble} onOk={() => tutRef.current?.ok()} />}
      {!result && tut?.uiArrow && <GuideArrow selector={tut.uiArrow} />}
      {result && <BattleResults result={result} onClose={handleClose} defense={isDefend} needed={needed ?? []} />}
      {/* Once the raid resolves, the results panel's "Go Home" is the ONLY exit — so the status screen
          is never skipped. Bailing an in-progress raid = the top-right ✕. */}
    </div>
  );
}

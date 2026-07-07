import { useMemo, useState } from 'react';
import { ITEMS, itemIconPath } from '@wn/shared';
import type { BattleResult } from '../engine/BattleStage';

/** Pre-fill the loot pick: parts the player marked NEEDED first, then the rest — both in destruction
 *  order — until the survivor slots run out (salvage.md §2; owner design 2026-07-02). */
function prefill(lootOrder: readonly string[], needed: readonly string[], slots: number): Record<string, number> {
  const queue = [...lootOrder.filter((id) => needed.includes(id)), ...lootOrder.filter((id) => !needed.includes(id))];
  const take: Record<string, number> = {};
  for (const id of queue.slice(0, Math.max(0, slots))) take[id] = (take[id] ?? 0) + 1;
  return take;
}

const RES_ICON: Record<string, string> = {
  bio: '/sprites/icons/icon-resource-biological.png',
  water: '/sprites/icons/icon-resource-water.png',
  mech: '/sprites/icons/icon-resource-mechanical.png',
  gold: '/sprites/icons/icon-currency-gold.png',
};
const fmtTime = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Post-raid battle-details panel (the canonical VICTORY screen). The raid objective is
 * **reputation + resources**, not a kill — so this leads with the rep verdict and the captured haul.
 * RAID loot is a PLAYER PICK (the canonical "Parts Discovered" strip): each survivor carries one
 * part; the pick is pre-filled needed-first then destruction-order, adjustable with steppers, and
 * "Go Home" banks the chosen allocation. DEFENCE shows a static list (everything credits automatically).
 */
export function BattleResults({ result, onClose, defense = false, needed = [] }: { result: BattleResult; onClose: (chosen?: Record<string, number>) => void; defense?: boolean; needed?: readonly string[] }) {
  const r = result;
  // dropped totals per part id (from the destruction-ordered list) + the player's current pick
  const dropped = useMemo(() => {
    const d: Record<string, number> = {};
    for (const id of r.lootOrder) d[id] = (d[id] ?? 0) + 1;
    return d;
  }, [r.lootOrder]);
  const [take, setTake] = useState<Record<string, number>>(() => (defense ? {} : prefill(r.lootOrder, needed, r.survivors)));
  const taken = Object.values(take).reduce((s, n) => s + n, 0);
  const bump = (id: string, delta: number) => {
    setTake((t) => {
      const cur = t[id] ?? 0;
      const next = Math.max(0, Math.min(dropped[id] ?? 0, cur + delta));
      if (next === cur || (delta > 0 && taken >= r.survivors)) return t;
      return { ...t, [id]: next };
    });
  };
  const pickable = !defense && r.lootOrder.length > 0;
  // Defence (raiders hit your town): win = you held the well. `structuresDestroyed` is YOUR losses; the
  // labels flip so the panel reads from the defender's side.
  const title = defense ? (r.win ? 'BASE HELD!' : 'OVERRUN') : (r.win ? 'VICTORY!' : 'REPELLED');
  // Cinematic outcome banner (owner art): side (attack/defend) × result (win/loss) → one of four keys.
  const banner = `/ui/battle-${defense ? 'defend' : 'attack'}-${r.win ? 'victory' : 'failed'}.png`;
  const sub = defense
    ? (r.win
        ? 'You held the line — the OASIS well stands and the raiders broke against your defences.'
        : 'The raiders took the well. Rebuild your defences and hold next time.')
    : (r.win
        ? 'You overpowered your foe and gained reputation across the wasteland!'
        : 'The raiders held — you didn’t gain enough reputation. Regroup and try again.');
  return (
    <div className="battle-results-overlay">
      <div className="battle-results wn-window">
        <div className={`br-banner${r.win ? ' win' : ' loss'}`}>
          <img src={banner} alt="" />
          <div className={`br-title${r.win ? ' win' : ''}`}>{title}</div>
        </div>
        <div className="br-body">
        <div className="br-sub">{sub}</div>
        <div className="br-stats">
          <div><span>Raiders Killed</span><b>{r.unitsKilled}</b></div>
          <div><span>{defense ? 'Structures Lost' : 'Units Lost'}</span><b>{defense ? r.structuresDestroyed : r.casualties}</b></div>
          {!defense && <div><span>Structures Destroyed</span><b>{r.structuresDestroyed}</b></div>}
          <div><span>{defense ? 'Defence Time' : 'Attack Time'}</span><b>{fmtTime(r.attackTimeSec)}</b></div>
          <div><span>Reputation Earned</span><b className={r.rep >= 0 ? 'pos' : 'neg'}>{r.rep >= 0 ? '+' : ''}{r.rep}</b></div>
          <div><span>Experience</span><b>{r.xp}</b></div>
        </div>
        <div className="br-res-title">{defense ? 'Salvage' : 'Resources Won'}</div>
        <div className="br-res">
          {/* no gold row — battles NEVER drop gold (chapter endings/level-ups/real-money only, combat.md §9) */}
          {(['bio', 'water', 'mech'] as const).map((k) => (
            <div key={k} className="br-res-item">
              <img src={RES_ICON[k]} alt={k} /><span>{r.resources[k]}</span>
            </div>
          ))}
        </div>
        {/* RAID: the "Parts Discovered" PICK — each survivor carries ONE part home (canonical strip;
            owner rules 2026-07-02). Pre-filled needed-first → destruction order; steppers to adjust. */}
        {pickable && (
          <>
            <div className="br-res-title">Parts Discovered — taking {taken}/{r.survivors}</div>
            {r.survivors === 0 && <div className="br-parts-none">No survivors — nobody left to carry parts home.</div>}
            <div className="br-res br-parts">
              {Object.entries(dropped).map(([id, avail]) => {
                const n = take[id] ?? 0;
                return (
                  <div key={id} className={`br-part${n > 0 ? ' picked' : ''}`} title={`${ITEMS[id]?.name ?? id} — ${avail} found${needed.includes(id) ? ' · marked needed' : ''}`}>
                    {ITEMS[id]?.hasIcon ? <img src={itemIconPath(id)} alt={ITEMS[id]!.name} /> : <span className="br-part-glyph" aria-hidden>📦</span>}
                    <span className="br-part-count">{n}/{avail}</span>
                    <span className="br-part-btns">
                      <button aria-label={`take one more ${ITEMS[id]?.name ?? id}`} disabled={n >= avail || taken >= r.survivors} onClick={() => bump(id, 1)}>▲</button>
                      <button aria-label={`take one fewer ${ITEMS[id]?.name ?? id}`} disabled={n <= 0} onClick={() => bump(id, -1)}>▼</button>
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
        {/* DEFENCE: static list — everything on your ground was collected automatically. */}
        {defense && Object.keys(r.lootItems ?? {}).length > 0 && (
          <>
            <div className="br-res-title">Parts Recovered</div>
            <div className="br-res">
              {Object.entries(r.lootItems).map(([id, n]) => (
                <div key={id} className="br-res-item" title={ITEMS[id]?.name ?? id}>
                  {ITEMS[id]?.hasIcon ? <img src={itemIconPath(id)} alt={ITEMS[id]!.name} /> : <span aria-hidden>📦</span>}
                  <span>{n}</span>
                </div>
              ))}
            </div>
          </>
        )}
        <button className="wn-button br-home" onClick={() => onClose(pickable ? take : undefined)}>Go Home</button>
        </div>
      </div>
    </div>
  );
}

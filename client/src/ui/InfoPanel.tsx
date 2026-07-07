import type { SelectedInfo } from '../engine/IsoStage';
import { Window } from './Window';

const ICON = {
  housing: '/sprites/icons/icon-resource-housing.png',
  food: '/sprites/icons/icon-resource-food-fork-knife.png',
  water: '/sprites/icons/icon-resource-water.png',
};

const fmtHMS = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
};

/** Details for the selected building/road: caps it provides, health, harvest, upgrade, recycle/repair. */
export function InfoPanel({
  info,
  onUpgrade,
  onRepair,
  onDelete,
  onHarvest,
  onClose,
}: {
  info: SelectedInfo;
  onUpgrade: () => void;
  onRepair: () => void;
  onDelete: () => void;
  onHarvest?: () => void;
  onClose: () => void;
}) {
  const hasHp = info.maxHealth !== undefined && info.health !== undefined;
  const frac = hasHp ? Math.max(0, Math.min(1, info.health! / info.maxHealth!)) : 0;
  const hpColor = frac > 0.5 ? '#6fb04a' : frac > 0.25 ? '#d0b04a' : '#d05a4a';
  const damaged = hasHp && info.health! < info.maxHealth!;
  const caps = [
    { k: 'housing', icon: ICON.housing, v: info.housing },
    { k: 'food', icon: ICON.food, v: info.food },
    { k: 'water', icon: ICON.water, v: info.water },
  ].filter((c) => (c.v ?? 0) > 0);
  const anchored = info.x != null && info.y != null;
  return (
    <Window className={`infopanel${anchored ? ' infopanel--anchored' : ''}`} title={info.label} onClose={onClose} anchor={anchored ? { x: info.x!, y: info.y! } : undefined}>
      {info.tier !== undefined && info.tier > 0 && (
        <div className="row ip-tier-row">
          <span>Tier <b>{info.tier}</b></span>
          {/* "Time:" (to FULL) shares the tier row */}
          {info.harvest && <span className="ip-time">Time: <b>{info.harvest.msToFull > 0 ? fmtHMS(info.harvest.msToFull) : 'FULL'}</b></span>}
        </div>
      )}
      {caps.length > 0 && (
        <div className="ip-caps">
          {caps.map((c) => (
            <span className="ip-cap" key={c.k} title={c.k}>
              <img src={c.icon} alt="" /> +{c.v}
            </span>
          ))}
        </div>
      )}
      {hasHp && (
        <>
          <div className="row">
            Health <b>{info.health} / {info.maxHealth}</b>
          </div>
          <div className="hpbar">
            <div className="hpfill" style={{ width: `${frac * 100}%`, background: hpColor }} />
          </div>
        </>
      )}
      {/* HARVEST: the producer's primary action + its live buffer readout */}
      {info.harvest && onHarvest && (
        <>
          <button className="wn-button ip-primary" disabled={info.harvest.amount <= 0} onClick={onHarvest}>
            HARVEST
          </button>
          <div className="ip-buffer">
            <img src={info.harvest.icon} alt="" /> {info.harvest.amount} / {info.harvest.cap}
          </div>
        </>
      )}
      {/* UPGRADE (full-width primary) only for built tiers — a tier-0 ruin is RESTORE'd in the row below.
          The next tier's price sits above the button (short resources red, Store-style). */}
      {info.tier !== undefined && info.tier > 0 && info.canUpgrade && (
        <>
          {info.upgrade && info.upgrade.cost.length > 0 && (
            <div className="store-cost ip-upcost" title={`Upgrade to ${info.upgrade.name}`}>
              {info.upgrade.cost.map((c, i) => (
                <span key={i} className={c.have < c.need ? 'short' : ''}>
                  <img src={c.icon} alt="" />{c.need}
                </span>
              ))}
            </div>
          )}
          {info.upgrade && info.upgrade.needs.length > 0 && (
            <div className="ip-needs">Requires: {info.upgrade.needs.join(', ')}</div>
          )}
          <button className="wn-button ip-primary" onClick={onUpgrade} title={info.upgrade ? `Upgrade to ${info.upgrade.name}` : undefined}>
            UPGRADE
          </button>
        </>
      )}
      {/* left button: RESTORE (tier-0 ruin, blue primary) else REPAIR (disabled unless damaged).
          RECYCLE is always 2nd (disabled for the unique well). */}
      <div className="ip-actions">
        {info.tier === 0 ? (
          <button className="wn-button ip-restore" onClick={onUpgrade}>
            RESTORE
          </button>
        ) : (
          <button className="wn-button wn-secondary ip-repair" disabled={!damaged} onClick={onRepair}>
            REPAIR
          </button>
        )}
        <button className="wn-button wn-warning ip-recycle" disabled={!info.recyclable} onClick={onDelete}>
          RECYCLE
        </button>
      </div>
    </Window>
  );
}

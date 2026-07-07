import { useEffect, useState } from 'react';
import type { ScavengeView } from '../engine/IsoStage';
import { Window } from './Window';

const RES_ICON = {
  biological: '/sprites/icons/icon-resource-biological.png',
  mineral: '/sprites/icons/icon-resource-mineral.png',
  mechanical: '/sprites/icons/icon-resource-mechanical.png',
} as const;

/** HH:MM:SS, matching the canonical clock readout (1s → 00:00:01, 60s → 00:01:00). */
function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [h, m, s % 60].map((v) => String(v).padStart(2, '0')).join(':');
}

/**
 * The per-rubble scavenge windowlet — a 9-slice frame (`.wn-window`) anchored above the selected
 * rubble. Shows the colonist cost + time; SCAVENGE starts the timed clear, then it shows a live
 * countdown (driven off the authoritative `endsAt`) until the engine removes the rubble.
 */
export function ScavengePopup({ view, onScavenge, onCancel, onClose }: { view: ScavengeView; onScavenge: () => void; onCancel: () => void; onClose: () => void }) {
  const scavenging = view.scavenging;     // crew dispatched → offer CANCEL (even mid-walk)
  const counting = view.endsAt != null;   // clock started (worker on site) → live countdown
  const [, force] = useState(0);
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(() => force((n) => n + 1), 250); // tick the countdown
    return () => clearInterval(id);
  }, [counting]);
  const remain = counting ? (view.endsAt! - Date.now()) / 1000 : view.seconds;
  const y = view.yield;
  const loot = ([['biological', y.biological], ['mineral', y.mineral], ['mechanical', y.mechanical]] as const).filter(([, v]) => v > 0);
  return (
    <Window className="scavenge-popup" title={view.label} onClose={onClose} anchor={{ x: view.x, y: view.y }}>
      <div className="sv-row">Population: <b>{view.colonists}</b></div>
      <div className="sv-row">Time: <b>{clock(remain)}</b></div>
      {loot.length > 0 && (
        <div className="sv-loot" title="Salvage yield">
          {loot.map(([k, v]) => (
            <span key={k}><img src={RES_ICON[k]} alt={k} />+{v}</span>
          ))}
        </div>
      )}
      {view.parts.length > 0 && (
        <div className="sv-parts" title="Parts inside — every pile holds its own, fixed find">
          {view.parts.map((p) => (
            <span key={p.id} title={p.name}>
              {p.icon ? <img src={p.icon} alt={p.name} /> : <b>{p.name}</b>}
              {p.qty > 1 && <em>×{p.qty}</em>}
            </span>
          ))}
        </div>
      )}
      {scavenging
        ? <button className="wn-button wn-warning sv-go" onClick={onCancel}>CANCEL</button>
        : (!view.canStore
          ? <div className="sv-locked">Repair the well to store salvage</div>
          : !view.inWaterRange
            ? <div className="sv-locked">Out of water range — extend your wells</div>
            : <button className="wn-button sv-go" onClick={onScavenge}>SCAVENGE</button>)
      }
    </Window>
  );
}

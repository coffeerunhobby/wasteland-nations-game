import type { CompletionView } from '../engine/IsoStage';
import { Window } from './Window';

/**
 * The "you need these items to complete your building" panel — opens when the blue ✓ of a
 * gated build job is clicked (the Auxiliary Well's 1× Car Battery bill, catalog `completionParts`).
 * Have-counts join the bill against the LIVE parts inventory, so scavenging with the panel open
 * updates it. FINISH spends the parts and raises the building; closing keeps the job READY — the
 * ✓ stays up for another try once the missing parts are found (salvage.md §3).
 */
export function CompletionPanel({ view, parts, onFinish, onClose }: { view: CompletionView; parts: Readonly<Record<string, number>>; onFinish: () => void; onClose: () => void }) {
  const rows = view.parts.map((p) => ({ ...p, have: parts[p.id] ?? 0 }));
  const short = rows.some((r) => r.have < r.need);
  return (
    <Window className="completion-dialog" title={view.name} onClose={onClose} overlay>
      <p className="completion-msg">You need these items to complete your building:</p>
      <div className="completion-parts">
        {rows.map((r) => (
          <div key={r.id} className={`completion-part${r.have < r.need ? ' completion-short' : ''}`}>
            <img src={r.icon} alt="" draggable={false} />
            <span className="completion-name">{r.name}</span>
            <span className="completion-count">{r.have} / {r.need}</span>
          </div>
        ))}
      </div>
      {short && <p className="completion-tip">Scavenge the wasteland for the missing parts — or take them in a raid.</p>}
      <button className="wn-button completion-finish" disabled={short} onClick={onFinish}>
        FINISH
      </button>
    </Window>
  );
}

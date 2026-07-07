import type { WarnView } from '../engine/IsoStage';
import { Window } from './Window';

const WORKER_ICON = '/sprites/icons/icon-resource-idle-workers.png';

/**
 * Engine-general warning modal (e.g. "NEED MORE COLONISTS"). Uses the shared window frame
 * (`.wn-window`, red close + title) over a dimmed backdrop, and our primary `.wn-button` for OK.
 * The engine pushes a {@link WarnView} via `onWarn`; OK / click-outside / the red X dismiss it.
 */
export function WarnDialog({ view, onClose }: { view: WarnView; onClose: () => void }) {
  return (
    <Window className="warn-dialog" title={view.title} onClose={onClose} overlay>
      <p className="warn-msg">{view.message}</p>
      {(view.rows || view.required !== undefined) && (
        <div className="warn-required">
          {view.rows ? (
            view.rows.map((r, i) => (
              <span key={i} className={`warn-count${r.have < r.need ? ' short' : ''}`}>
                <img src={r.icon} alt="" />
                {r.have} / {r.need}
              </span>
            ))
          ) : (
            <span className="warn-count">
              <img src={WORKER_ICON} alt="" />
              {view.have} / {view.required}
            </span>
          )}
        </div>
      )}
      <p className="warn-tip">{view.tip}</p>
      <button className="wn-button warn-ok" onClick={onClose}>
        OK
      </button>
    </Window>
  );
}

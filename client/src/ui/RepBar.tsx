import { DEFAULT_REP_MIN, DEFAULT_REP_MAX } from '@wn/shared';

/**
 * The battle REPUTATION BAR (the canonical top gauge; owner art `/ui/reputation-bar.png`).
 * A BIPOLAR gauge anchored at the big centre disc = rep 0 (owner, 2026-07-04):
 *  - negative rep → a RED fill grows LEFTWARD from the disc (full left lane at −37);
 *  - positive rep → a BLUE fill grows RIGHTWARD from the disc (full right lane at +37);
 *  - one colour at a time, the rest of the trough stays black, nothing paints the disc.
 * Bounds are FIXED at ±37 for BOTH modes (owner, 2026-07-04: "no more weird numbers"), and the
 * value arrives already in the viewer's perspective — battleRep() scores a DEFENCE from the
 * defender's side (each dead raider is blue bonus, each lost structure pulls red), so the bar
 * never re-mirrors it.
 */

export function RepBar({ rep }: { rep: number }) {
  const min = DEFAULT_REP_MIN, max = DEFAULT_REP_MAX;
  // DEBUG: `?repbar` in the URL forces BOTH lanes to 100% for geometry checks (owner, 2026-07-04)
  const dbg = typeof location !== 'undefined' && new URLSearchParams(location.search).has('repbar');
  const leftFill = dbg ? 1 : rep < 0 ? Math.min(1, rep / min) : 0;  // fraction of the LEFT lane, disc-anchored
  const rightFill = dbg ? 1 : rep > 0 ? Math.min(1, rep / max) : 0; // fraction of the RIGHT lane, disc-anchored
  const badge = rep > 0 ? `+${rep}` : `${rep}`;
  return (
    <div className="rep-bar" style={{ backgroundImage: "url('/ui/reputation-bar.png')" }} title={`Reputation ${badge} (${min}…+${max})`}>
      <div className="rep-trough">
        {/* INTEGER-PX geometry (owner, 2026-07-04: no floating points) — all boxes live in
            styles.css on the fixed 548×52 canvas; only the fill widths are dynamic */}
        <div className="rep-lane rep-lane--l">
          <div className="rep-fill rep-fill--red rep-fill--right" style={{ width: `${leftFill * 100}%` }} />
        </div>
        <div className="rep-lane rep-lane--r">
          <div className="rep-fill rep-fill--blue" style={{ width: `${rightFill * 100}%` }} />
        </div>
        {/* the CENTRE DISC is the live readout — the current rep sits in it */}
        <div className="rep-badge">{badge}</div>
      </div>
      <span className="rep-end rep-min">{min}</span>
      <span className="rep-end rep-max">+{max}</span>
    </div>
  );
}

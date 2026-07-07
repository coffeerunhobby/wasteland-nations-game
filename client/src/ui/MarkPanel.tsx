import { useState } from 'react';
import type { IsoStage } from '../engine/IsoStage';

/** Admin Mark tool readout: the cells you've clicked, as a space-separated `gx,gy` list ready to
 * copy-paste. Shown while Mark mode is on (the engine renders the coordinate grid on the map). */
export function MarkPanel({ marks, stage }: { marks: { gx: number; gy: number }[]; stage: IsoStage }) {
  const [copied, setCopied] = useState(false);
  const text = marks.map((m) => `${m.gx},${m.gy}`).join(' ');
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <div className="mark-panel">
      <div className="mark-head">
        <span>Marked cells ({marks.length})</span>
        <button className="mark-x" title="Stop marking" onClick={() => stage.toggleMarkMode()}>✕</button>
      </div>
      <textarea className="mark-list" readOnly value={text} placeholder="Click cells on the map to mark them…" />
      <div className="mark-actions">
        <button className="wn-button mark-copy" disabled={!text} onClick={copy}>{copied ? 'Copied!' : 'Copy'}</button>
        <button className="wn-button wn-secondary mark-clear" disabled={!marks.length} onClick={() => stage.clearMarks()}>Clear</button>
      </div>
    </div>
  );
}

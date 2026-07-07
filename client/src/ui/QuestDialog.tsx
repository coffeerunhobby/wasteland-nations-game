import type { QuestView } from '../engine/IsoStage';

/** Advisor speech bubble shown when a quest begins (portrait + text + OK). */
export function QuestDialog({ dialog, onOk }: { dialog: NonNullable<QuestView['dialog']>; onOk: () => void }) {
  return (
    <div className="questdialog">
      <div className="qd-backdrop" />
      <div className="qd-bubble wn-window">
        <div className="qd-name">{dialog.name}</div>
        <p className="qd-text">{dialog.text}</p>
        <button className="wn-button qd-ok" onClick={onOk}>
          OK
        </button>
      </div>
      {/* animated advisor (alpha-keyed webm loop) with the still as poster/fallback. The browser
          pauses muted video in hidden tabs — resume on pause so a tab-switch never freezes her
          (there are no controls, so a pause is never the player's doing). */}
      {dialog.video ? (
        <video
          className="qd-portrait"
          style={{ marginBottom: `${-55 + dialog.lift}px` }} // per-advisor grounding: each clip's bottom padding differs
          src={dialog.video}
          poster={dialog.portrait ?? undefined}
          autoPlay muted loop playsInline
          onPause={(e) => { if (document.visibilityState === 'visible') void e.currentTarget.play().catch(() => {}); }}
        />
      ) : (
        dialog.portrait && <img className="qd-portrait" style={{ marginBottom: `${-55 + dialog.lift}px` }} src={dialog.portrait} alt={dialog.name} />
      )}
    </div>
  );
}

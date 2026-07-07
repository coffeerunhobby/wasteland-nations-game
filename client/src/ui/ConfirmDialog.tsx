import { Window } from './Window';

/**
 * Generic two-button "Are you sure?" modal on the shared window frame — the destructive twin of
 * {@link WarnDialog}. First (and namesake) use: the RECYCLE button's double confirmation
 * (owner, 2026-07-03). `confirmLabel` is the destructive action; CANCEL / the red ✕ / clicking
 * outside all back out.
 */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Window className="confirm-dialog" title={title} onClose={onCancel} overlay>
      <p className="confirm-msg">{message}</p>
      <div className="confirm-actions">
        <button className="wn-button wn-warning confirm-go" onClick={onConfirm}>{confirmLabel}</button>
        <button className="wn-button wn-secondary" onClick={onCancel}>CANCEL</button>
      </div>
    </Window>
  );
}

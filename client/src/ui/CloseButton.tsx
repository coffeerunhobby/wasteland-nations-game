/** The round red close icon, top-right of a panel. Shared by every info box. */
export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button className="close-btn" onClick={onClose} aria-label="Close" title="Close">
      <img src="/ui/close32.png" alt="" />
    </button>
  );
}

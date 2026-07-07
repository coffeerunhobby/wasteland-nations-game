import type { ReactNode } from 'react';
import { CloseButton } from './CloseButton';

/**
 * The one window primitive every info box goes through, so they all share the same ruleset: the steel
 * 9-slice frame (`wn-window`), a red close button (top-right), and an optional title.
 * - `anchor` pins it over a screen point (e.g. above a tile); without it the window flows where placed.
 * - `overlay` wraps it in a dimmed, click-outside-to-close backdrop (for modal windows).
 */
export function Window({
  className = '',
  title,
  onClose,
  anchor,
  overlay = false,
  children,
}: {
  className?: string;
  title?: string;
  onClose?: () => void;
  anchor?: { x: number; y: number } | undefined;
  overlay?: boolean;
  children: ReactNode;
}) {
  const win = (
    <div
      className={`wn-window ${className}`.trim()}
      style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
      onClick={overlay ? (e) => e.stopPropagation() : undefined}
    >
      {onClose && <CloseButton onClose={onClose} />}
      {title != null && <h3 className="wn-window-title">{title}</h3>}
      {children}
    </div>
  );
  return overlay ? <div className="wn-overlay" onClick={onClose}>{win}</div> : win;
}

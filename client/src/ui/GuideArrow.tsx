import { useEffect, useState } from 'react';

/**
 * A bouncing blue tutorial arrow that hovers just above a target DOM element (found by CSS
 * `selector`) and points down at it. It re-reads the target's bounding box every frame, so it
 * tracks the element as layout shifts, the store scrolls, or the target appears/disappears
 * (renders nothing while the target is absent). Purely a guide — `pointer-events: none`.
 */
export function GuideArrow({ selector }: { selector: string }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      // LAST match wins: later in the DOM ≈ rendered on top (an overlay's target beats one under it),
      // so a comma-list selector can guide "the map's card once the map opens, else the globe".
      const all = document.querySelectorAll(selector);
      const el = (all[all.length - 1] ?? null) as HTMLElement | null;
      if (el) {
        const r = el.getBoundingClientRect();
        setPos({ x: r.left + r.width / 2, y: r.top });
      } else {
        setPos((p) => (p === null ? p : null));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [selector]);
  if (!pos) return null;
  return (
    <div className="guide-arrow" style={{ left: pos.x, top: pos.y }} aria-hidden>
      <svg viewBox="0 0 40 52" width="40" height="52">
        <path d="M20 50 L4 24 H13 V2 H27 V24 H36 Z" />
      </svg>
    </div>
  );
}

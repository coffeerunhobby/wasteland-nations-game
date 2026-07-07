/** Bottom-right steel cluster: the region map (big circle) + inventory & research (the two small ones).
 * Slot centres are % of the frame art (`/ui/bottom-right.png`), measured from the dark slot interiors.
 * Town-only — battle screens don't render it (owner, 2026-07-03: useless there; ✕ closes a raid). */
export type BottomPanel = 'map' | 'inventory' | 'research';

// centres/diameters are % of the frame art (bottom-right.png — the 2026-07-07 UPRIGHT master
// 703×1479: a narrow vertical column so it doesn't eat the width on a mobile screen; the three
// slots are TRUE circles stacked inventory→journal→map, with the big map at the bottom (thumb-reach).
// Owner-measured centres (master px): inventory 528,230 · journal 528,530 · map 344,1090. `fit`
// shrinks the icon INSIDE the slot (the 64px part icons fill their canvas, so at 100% they'd poke
// out of the steel ring).
const SLOTS: { id: BottomPanel; label: string; glyph?: string; img?: string; x: number; y: number; d: number; fit?: number; dx?: number; dy?: number }[] = [
  { id: 'inventory', label: 'Inventory', img: '/sprites/icons/icon-part-backpack.png', x: 75.1, y: 15.6, d: 33, fit: 77.5 }, // 62 × 1.25 (owner)
  { id: 'research', label: 'Journal', img: '/sprites/icons/icon-part-journal.png', x: 75.1, y: 35.8, d: 33, fit: 82.5 }, // 66 × 1.25 (owner)
  { id: 'map', label: 'Region map', img: '/ui/map-globe-small.png', x: 48.9, y: 73.7, d: 86, fit: 80 },
];

export function BottomHud({ onOpen }: { onOpen: (p: BottomPanel) => void }) {
  return (
    <div className="hud-br" style={{ backgroundImage: "url('/ui/bottom-right.png')" }}>
      {SLOTS.map((s) => (
        <button
          key={s.id}
          className="hud-br-slot"
          style={{ left: `${s.x}%`, top: `${s.y}%`, width: `${s.d}%` }}
          title={s.label}
          aria-label={s.label}
          data-guide={s.id === 'map' ? 'map-globe' : undefined}
          onClick={() => onOpen(s.id)}
        >
          {s.img ? (
            <img
              src={s.img}
              alt=""
              style={s.fit || s.dx || s.dy ? { ...(s.fit ? { width: `${s.fit}%`, height: `${s.fit}%` } : {}), ...(s.dx || s.dy ? { transform: `translate(${s.dx ?? 0}px, ${s.dy ?? 0}px)` } : {}) } : undefined}
            />
          ) : <span aria-hidden>{s.glyph}</span>}
        </button>
      ))}
    </div>
  );
}

import type { GainView } from '../engine/IsoStage';

const ICON = {
  gold: '/sprites/icons/icon-currency-gold.png',
  biological: '/sprites/icons/icon-resource-biological.png',
  mineral: '/sprites/icons/icon-resource-mineral.png',
  mechanical: '/sprites/icons/icon-resource-mechanical.png',
} as const;

export interface Floater extends GainView {
  id: number;
}

/**
 * BG-style "resources gained" cues: the icon + `+N` materialises over the source, drifts up a short
 * distance and fades (no bounce/arc). One cue per gain event; each removes itself on animation end.
 */
export function Floaters({ floats, onDone }: { floats: Floater[]; onDone: (id: number) => void }) {
  return (
    <>
      {floats.map((f) => {
        const rows = ([
          ['biological', f.biological],
          ['mineral', f.mineral],
          ['mechanical', f.mechanical],
          ['gold', f.gold],
        ] as const).filter(([, v]) => v > 0);
        if (!rows.length) return null;
        return (
          <div key={f.id} className="gain-float" style={{ left: f.x, top: f.y }} onAnimationEnd={() => onDone(f.id)}>
            {rows.map(([k, v]) => (
              <span className={`gain-row gain-${k}`} key={k}>
                <img src={ICON[k]} alt="" />+{v}
              </span>
            ))}
          </div>
        );
      })}
    </>
  );
}

import type { BottomPanel } from './BottomHud';
import { Window } from './Window';

const COPY: Record<BottomPanel, { title: string; body: string }> = {
  map: { title: 'Region Map', body: 'A strategic map of the surrounding region — neighbouring camps, resource sites and raid targets. Coming soon.' },
  inventory: { title: 'Inventory', body: 'Parts you salvage — batteries, energy cells, scrap, filters — will be stored here and spent on supplied builds. Coming soon.' },
  research: { title: 'Research', body: 'Unlock building tiers, defences and tech from the bunker library. Coming soon.' },
};

/** Placeholder window for the bottom-right panels that aren't built yet. */
export function ComingSoon({ panel, onClose }: { panel: BottomPanel; onClose: () => void }) {
  const { title, body } = COPY[panel];
  return (
    <Window className="coming-soon" title={title} onClose={onClose} overlay>
      <p className="cs-body">{body}</p>
      <button className="wn-button wn-secondary cs-ok" onClick={onClose}>OK</button>
    </Window>
  );
}

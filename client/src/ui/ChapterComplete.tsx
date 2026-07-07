import { useState } from 'react';
import type { QuestView } from '../engine/IsoStage';

const ICON: Record<string, string> = {
  biological: '/sprites/icons/icon-resource-biological.png',
  mineral: '/sprites/icons/icon-resource-mineral.png',
  mechanical: '/sprites/icons/icon-resource-mechanical.png',
  gold: '/sprites/icons/icon-currency-gold.png',
};

/**
 * The CHAPTER COMPLETE screen: chapter art over a steel plate, the title
 * banner, a one-line epilogue, the chapter reward row (a gold faucet, with level-ups + real money),
 * and CONTINUE. Art loads from `/ui/chapter/<chapterId>-end.png` when it exists (art-pipeline delivered);
 * until then the art slot renders a dark plate — the screen works without it.
 * (The canonical design also had INVITE FRIENDS / SHARE — social comes with the social update.)
 */
export function ChapterComplete({ view, onContinue }: { view: NonNullable<QuestView['chapterEnd']>; onContinue: () => void }) {
  const [artOk, setArtOk] = useState(true);
  const rewards = (['biological', 'mineral', 'mechanical', 'gold'] as const)
    .map((k) => ({ k, n: view.reward[k] ?? 0 }))
    .filter((r) => r.n > 0);
  return (
    <div className="chapter-overlay">
      <div className="chapter-panel wn-window">
        <div className="chapter-art">
          {artOk && <img src={`/ui/chapter/${view.id}-end.png`} alt="" onError={() => setArtOk(false)} />}
          <div className="chapter-banner">{view.title}</div>
        </div>
        <div className="chapter-body">
          <div className="chapter-sub">{view.subtitle}</div>
          <div className="chapter-reward-label">REWARD</div>
          <div className="chapter-rewards">
            {rewards.map((r) => (
              <span key={r.k} className="chapter-reward">
                <img src={ICON[r.k]} alt={r.k} /> {r.n}
              </span>
            ))}
          </div>
          <button className="wn-button chapter-continue" onClick={onContinue}>CONTINUE</button>
        </div>
      </div>
    </div>
  );
}

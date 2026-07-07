import { useState } from 'react';

/**
 * The LEVEL UP screen: "LEVEL N" banner over celebration
 * art, the CONGRATULATIONS line, the REWARD row (5 Gold per level crossed — one of gold's three
 * canonical faucets, progression.md), CONTINUE. Renders on the chapter-panel plates — same steel.
 * Art loads from `/ui/levelup.png` when it exists; until then the slot is a dark plate and the
 * screen works without it. (The canonical SHARE button waits for the social update.)
 */
export function LevelUp({ level, gold, onContinue }: { level: number; gold: number; onContinue: () => void }) {
  const [artOk, setArtOk] = useState(true);
  return (
    <div className="chapter-overlay">
      <div className="chapter-panel wn-window">
        <div className="chapter-art">
          {artOk && <img src="/ui/levelup.png" alt="" onError={() => setArtOk(false)} />}
          <div className="chapter-banner">LEVEL {level}</div>
        </div>
        <div className="chapter-body">
          <div className="chapter-reward-label">CONGRATULATIONS!</div>
          <div className="chapter-sub">
            You reached level {level}! Your colony is expanding and the wasteland will be yours for the taking.
          </div>
          <div className="chapter-reward-label">REWARD</div>
          <div className="chapter-rewards">
            <span className="chapter-reward">
              <img src="/sprites/icons/icon-currency-gold.png" alt="gold" /> {gold}
            </span>
          </div>
          <button className="wn-button chapter-continue" onClick={onContinue}>CONTINUE</button>
        </div>
      </div>
    </div>
  );
}

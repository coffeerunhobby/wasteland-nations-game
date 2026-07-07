import { ITEMS, itemIconPath } from '@wn/shared';
import { Window } from './Window';

/**
 * The parts INVENTORY window (bottom-right backpack) — docs/MECHANICS/salvage.md §2b. Mirrors the
 * original's screen: a grid of part cards (name header, big icon, orange count badge) over a WISH LIST
 * strip ("Ask your friends for these parts!" + REQUEST PARTS — social, stubbed until friends exist).
 * Each card carries a NEEDED toggle: marked items are pre-picked on the raid victory screen's loot
 * allocation (salvage.md §2). (Marking a part you own none of needs the wish-list pass — later.)
 */
export function InventoryPanel({ parts, needed, onToggleNeeded, onClose }: { parts: Record<string, number>; needed: readonly string[]; onToggleNeeded: (id: string) => void; onClose: () => void }) {
  const owned = Object.entries(parts).filter(([, n]) => n > 0);
  return (
    <Window className="inventory-panel" title="Inventory" onClose={onClose} overlay>
      {owned.length === 0 ? (
        <p className="inv-empty">Nothing salvaged yet — scavenge the rubble around camp to find parts.</p>
      ) : (
        <div className="inv-grid">
          {owned.map(([id, n]) => {
            const def = ITEMS[id];
            const isNeeded = needed.includes(id);
            return (
              <div className="inv-card" key={id} title={def?.name ?? id}>
                <div className="inv-card-name">{def?.name ?? id}</div>
                {def?.hasIcon ? (
                  <img className="inv-card-icon" src={itemIconPath(id)} alt="" />
                ) : (
                  <span className="inv-card-icon inv-card-glyph" aria-hidden>📦</span>
                )}
                <span className="inv-count">{n}</span>
                <label className={`inv-needed${isNeeded ? ' on' : ''}`} title="Raiders grab needed parts first">
                  <input type="checkbox" checked={isNeeded} onChange={() => onToggleNeeded(id)} />
                  needed
                </label>
              </div>
            );
          })}
        </div>
      )}
      <div className="inv-wishlist">
        <div>
          <div className="inv-wish-title">WISH LIST</div>
          <div className="inv-wish-hint">Ask your friends for these parts!</div>
        </div>
        <button className="wn-button wn-secondary" disabled title="Friends & gifting come with the social update">
          REQUEST PARTS
        </button>
      </div>
    </Window>
  );
}

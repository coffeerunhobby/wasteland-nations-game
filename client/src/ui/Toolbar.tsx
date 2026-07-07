import type { IsoStage } from '../engine/IsoStage';

/** Admin menu — Damage / Reset / Clear / Reset All. Hidden until toggled by the HUD screw (`admin`).
 * (No more tool buttons: Build lives on the command panel's first tab; deselect is the infobox X.) */
export function Toolbar({ stage, admin = false }: { stage: IsoStage | null; admin?: boolean }) {
  if (!admin) return null;
  return (
    <div className="toolbar">
      <button className="del" title="Damage the selected building (testing)" onClick={() => stage?.damageSelected(100)}>Damage</button>
      <button title="Mark cells — show grid coordinates and click cells to build a copy-paste list" onClick={() => stage?.toggleMarkMode()}>Mark</button>
      <button onClick={() => stage?.resetDemo()}>Reset</button>
      <button onClick={() => stage?.clearAll()}>Clear</button>
      <button
        className="del"
        title="Wipe EVERYTHING to a fresh account (buildings, roads, quests, XP, money, resources) — for testing"
        onClick={() => {
          if (confirm('Reset ALL progress to a fresh account? (buildings, quests, XP, money, resources)')) stage?.wipeAll();
        }}
      >
        Reset All
      </button>
    </div>
  );
}

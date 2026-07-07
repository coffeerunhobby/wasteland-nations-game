import { useState } from 'react';
import type { IsoStage } from '../engine/IsoStage';
import type { HudStats } from './TopHud';

/** Docked bottom-left command panel. The frame art (tab row + slot row) is the background; clickable
 * tab + slot overlays sit on top. Positions are % of the frame (1672×463) so they scale with it.
 *
 * The SLOT ROW is the social/supply bar: slot 0 = "NEED A BATTERY?" (item-supply prompt), the rest
 * are friend/invite slots. (Building selection lives off the tabs — wired later.) */

const TABS = ['build', 'buildings', 'radio', 'production', 'supply', 'combat'] as const;
type TabId = (typeof TABS)[number];
const TAB_X = [9.0, 18.5, 28.2, 37.7, 47.5, 57.2]; // left % of each tab (from frame detection)
const TAB = { y: 5.6, w: 8.9, h: 21.0 };

// Slot centres in FRAME pixels (1672×463). slot 0 = battery (owner-measured); 1..6 estimated until given.
const SLOT_CX = [255, 470, 660, 850, 1040, 1230, 1420];
const SLOT_CY = 281;
const SLOT_W = 150;
const SLOT_H = 205;
const FW = 1672, FH = 463;
const pct = (cx: number, cy: number) => ({
  left: `${((cx - SLOT_W / 2) / FW) * 100}%`,
  top: `${((cy - SLOT_H / 2) / FH) * 100}%`,
  width: `${(SLOT_W / FW) * 100}%`,
  height: `${(SLOT_H / FH) * 100}%`,
});

export function CommandPanel({ stage: _stage, stats: _stats, onBuild, onCombat }: { stage: IsoStage; stats: HudStats; onBuild: () => void; onCombat: () => void }) {
  const [tab, setTab] = useState<TabId>('build');

  return (
    <div className="cmd-panel">
      <img className="cmd-frame" src="/ui/command-panel-frame.png" alt="" draggable={false} />

      {TABS.map((id, i) => (
        <button
          key={id}
          className={`cmd-tab${id === tab ? ' active' : ''}`}
          data-guide={id === 'build' ? 'build-tab' : undefined}
          style={{ left: `${TAB_X[i]}%`, top: `${TAB.y}%`, width: `${TAB.w}%`, height: `${TAB.h}%` }}
          onClick={() => { setTab(id); if (id === 'build') onBuild(); else if (id === 'combat') onCombat(); }}
          title={id[0]!.toUpperCase() + id.slice(1)}
          aria-label={id}
        />
      ))}

      {SLOT_CX.map((cx, i) => (
        <div key={i} className="cmd-slot" style={pct(cx, SLOT_CY)}>
          {i === 0 ? (
            <button className="cmd-need-battery" title="A building needs a battery — get one">
              <img src="/ui/need-a-battery.png" alt="Need a battery?" />
            </button>
          ) : (
            <button className="cmd-invite" title="Invite a friend">
              <img src="/ui/invite-avatar-empty.png" alt="" />
              <span className="cmd-invite-label">INVITE</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

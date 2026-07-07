import { useState } from 'react';
import { buildingCost, type BuildingType, type BuildCost } from '@wn/shared';
import type { IsoStage, Tool } from '../engine/IsoStage';
import type { HudStats } from './TopHud';
import { GuideArrow } from './GuideArrow';

/** Thumbnail art per buildable type (the building sprite). */
const THUMB: Partial<Record<BuildingType, string>> = {
  dwelling: '/sprites/buildings/dwelling-simple-t1.png',
  townhall: '/sprites/buildings/townhall-t1.png',
  farm: '/sprites/buildings/farm-small-t1.png',
  auxwell: '/sprites/buildings/auxwell-t1.png',
  tower: '/sprites/buildings/stone-tower-t1.png',
  radio: '/sprites/buildings/radio-transmitter-t1.png',
  mill: '/sprites/buildings/mill-small-t1.png',
  mine: '/sprites/buildings/mine-small-t1.png',
  forge: '/sprites/buildings/forge-t1.png',
  storehouse: '/sprites/buildings/storehouse-t1.png',
  martial: '/sprites/buildings/martial-hall-t1.png',
};
const ROAD_THUMB = '/sprites/terrain/road-iso/m15.png'; // cross piece — placeholder until a proper road thumbnail lands
const RES = {
  biological: '/sprites/icons/icon-resource-biological.png',
  mineral: '/sprites/icons/icon-resource-mineral.png',
  mechanical: '/sprites/icons/icon-resource-mechanical.png',
};
/** Icon shown in front of each tab label. */
const TAB_ICON: Record<string, string> = {
  housing: '/sprites/icons/icon-resource-housing.png',
  production: '/sprites/icons/icon-resource-mechanical.png',
  defense: '/sprites/icons/icon-combat-shield-swords.png',
  walls: '/sprites/icons/icon-resource-idle-workers.png', // placeholder until a walls icon lands
};

interface Item { type?: BuildingType; tool?: Tool; name: string } // type = building; tool (no type) = special buildable (Road); neither = locked placeholder
const TABS: { id: string; label: string; items: Item[] }[] = [
  { id: 'housing', label: 'Housing', items: [{ type: 'townhall', name: 'Town Hall' }, { tool: 'road', name: 'Road' }, { type: 'dwelling', name: 'Simple Dwelling' }, { type: 'auxwell', name: 'Auxiliary Well' }] },
  { id: 'production', label: 'Production', items: [{ type: 'farm', name: 'Small Farm' }, { type: 'radio', name: 'Radio Transmitter' }, { type: 'mill', name: 'Small Mill' }, { type: 'mine', name: 'Small Mine' }, { type: 'forge', name: 'Forge' }, { type: 'storehouse', name: 'Storehouse' }] },
  { id: 'defense', label: 'Defense', items: [{ type: 'martial', name: 'Martial Hall' }, { type: 'tower', name: 'Stone Tower' }, { name: 'Sniper Tower' }, { name: 'Boulder Tower' }, { name: 'Rubble Catapult' }] },
  { id: 'walls', label: 'Walls', items: [{ name: 'Rusted Walls' }, { name: 'Reinforced Walls' }, { name: 'Stone Walls' }, { name: 'Barbed Wire' }] },
];

const COST_ICON: Record<keyof BuildCost, string | undefined> = { biological: RES.biological, mineral: RES.mineral, mechanical: RES.mechanical, gold: undefined };

/** The build menu — tabbed, responsive. BUILD picks the tool and closes; placement then enforces cost/cap. */
export function Store({ stage, stats, buildHint, onBuild, onClose }: { stage: IsoStage; stats: HudStats; buildHint?: BuildingType | null; onBuild: (t: Tool) => void; onClose: () => void }) {
  const [tab, setTab] = useState('housing');
  const items = TABS.find((t) => t.id === tab)!.items;
  // Tutorial guide: if an objective wants buildHint built, point at its tab (until selected), then its card.
  const hintTab = buildHint ? TABS.find((t) => t.items.some((it) => it.type === buildHint))?.id : undefined;
  const guideSelector = hintTab && tab !== hintTab ? `[data-guide-tab="${hintTab}"]` : hintTab ? `[data-guide-card="${buildHint}"]` : null;
  return (
    <div className="store-overlay" onClick={onClose}>
      <div className="store wn-window" onClick={(e) => e.stopPropagation()}>
        <div className="store-head">
          <div className="store-tabs">
            {TABS.map((t) => (
              <button key={t.id} className={t.id === tab ? 'active' : ''} data-guide-tab={t.id} onClick={() => setTab(t.id)}>
                <img className="store-tab-icon" src={TAB_ICON[t.id]} alt="" />{t.label}
              </button>
            ))}
          </div>
          <button className="store-close" onClick={onClose} aria-label="Close" title="Close">
            <img src="/ui/close32.png" alt="" />
          </button>
        </div>
        <div className="store-grid">
          {items.map((it, i) => it.tool === 'road'
            ? <RoadCard key={i} stage={stage} onBuild={onBuild} />
            : <Card key={i} item={it} stage={stage} stats={stats} onBuild={onBuild} />)}
        </div>
        <div className="store-foot store-res">
          <span><img src={RES.biological} alt="" />{stats.biological}</span>
          <span><img src={RES.mineral} alt="" />{stats.mineral}</span>
          <span><img src={RES.mechanical} alt="" />{stats.mechanical}</span>
        </div>
      </div>
      {guideSelector && <GuideArrow selector={guideSelector} />}
    </div>
  );
}

function Card({ item, stage, stats, onBuild }: { item: Item; stage: IsoStage; stats: HudStats; onBuild: (t: Tool) => void }) {
  if (!item.type) {
    return (
      <div className="store-card locked">
        <div className="store-lock">🔒</div>
        <div className="store-name">{item.name}</div>
      </div>
    );
  }
  const type = item.type;
  const cost = buildingCost(type);
  const cap = stage.capFor(type);
  const count = stage.buildingCount(type);
  const atCap = count >= cap;
  const have = stats as unknown as Record<string, number>;
  const keys = (Object.keys(cost) as (keyof BuildCost)[]).filter((k) => cost[k]);
  const afford = keys.every((k) => (have[k] ?? 0) >= (cost[k] ?? 0));
  const gated = stage.requiresTownhall(type) && stage.buildingCount('townhall') === 0; // needs a Town Hall first
  const disabled = atCap || !afford || gated;
  return (
    <div className={`store-card${gated ? ' gated' : ''}`} title={gated ? 'Requires a Town Hall first' : undefined}>
      <img className="store-thumb" src={THUMB[type]} alt="" />
      <div className="store-name">{item.name}</div>
      <div className="store-count">{count} / {cap}</div>
      <div className="store-cost">
        {keys.map((k) => (
          <span key={k} className={(have[k] ?? 0) < (cost[k] ?? 0) ? 'short' : ''}>
            {COST_ICON[k] && <img src={COST_ICON[k]} alt="" />}{cost[k]}
          </span>
        ))}
      </div>
      <button className={`wn-button store-build${disabled ? ' wn-secondary' : ''}`} data-guide-card={type} disabled={disabled} onClick={() => onBuild(type as Tool)}>
        BUILD
      </button>
    </div>
  );
}

/** Road is a painted tile, not a catalog building: cap/gate come from the engine, and it's free for now. */
function RoadCard({ stage, onBuild }: { stage: IsoStage; onBuild: (t: Tool) => void }) {
  const cap = stage.roadCap();
  const count = stage.roadCount();
  const unlocked = stage.roadsUnlocked();
  const atCap = count >= cap;
  const disabled = !unlocked || atCap;
  return (
    <div className={`store-card${!unlocked ? ' gated' : ''}`} title={!unlocked ? 'Requires a Town Hall first' : undefined}>
      <img className="store-thumb" src={ROAD_THUMB} alt="" />
      <div className="store-name">Road</div>
      <div className="store-count">{count} / {cap}</div>
      <div className="store-cost" />
      <button className={`wn-button store-build${disabled ? ' wn-secondary' : ''}`} disabled={disabled} onClick={() => onBuild('road')}>
        BUILD
      </button>
    </div>
  );
}

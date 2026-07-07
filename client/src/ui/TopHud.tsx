import { levelProgress, repLevelForPoints, repPointsForLevel } from '@wn/shared';
import type { Resources } from '../engine/IsoStage';

export type HudStats = { colonists: number; idle: number; fighters: number; defense: number; xp: number; reputation: number; cap: number; housing: number; food: number; water: number } & Resources;
/** The badge readout off the canonical curve (@wn/shared progression). The curve is exact; this is
 *  the interface, so it's the ONE place the values round (progression.md). */
const levelOf = (xp: number): { level: number; into: number; span: number; pct: number } => {
  const p = levelProgress(xp);
  const span = Math.round(p.span);
  return { level: p.level, into: Math.min(span, Math.round(p.into)), span, pct: Math.min(1, p.into / p.span) };
};

/**
 * The art-framed top HUD: a player panel (top-left) and a resource bar (top-right), each a steel
 * plate from `/ui/`. Values are overlaid on the plate's slots via percentage positions (tuned to the
 * art). Mapping (established layout): left = portrait·level·XP·Gold; right = the four meters.
 */
export function TopHud({ stats, playerName = 'Commander', onProfileClick, onToggleAdmin }: { stats: HudStats; playerName?: string; onProfileClick?: () => void; onToggleAdmin?: () => void }) {
  const { level, into, span, pct } = levelOf(stats.xp);
  return (
    <>
      {/* ── player panel ───────────────────────────────────────────── */}
      <div className="hud-panel hud-left" style={{ backgroundImage: "url('/ui/hud-left.png')" }}>
        {/* portrait circle → opens the account/profile window (art TBD) */}
        <button className="hud-portrait" onClick={onProfileClick} title="Account" aria-label="Account" />
        <div className="hud-name">{playerName}</div>
        <div className="hud-xp">
          <div className="hud-xp-fill" style={{ width: `${pct * 100}%` }} />
          <span className="hud-xp-text">{into} / {span} XP</span>
        </div>
        <div className="hud-level" title="Player level">{level}</div>
        {/* reputation = the combat scoreboard, banked ± from every battle's result.
            Level runs the leaderboard-fitted curve: level L from 52·L² points (progression.md) */}
        <div className="hud-rep-level" title={`Reputation level — next at ${repPointsForLevel(repLevelForPoints(stats.reputation) + 1)} points`}>{repLevelForPoints(stats.reputation)}</div>
        <div className="hud-rep-total" title={`Reputation points: ${stats.reputation} — earned (and lost) in battle`}>{stats.reputation}</div>
        <div className="hud-gold" title="Gold (premium)">
          <img className="hud-gold-icon" src={ICON.gold} alt="" />
          <span className="hud-gold-val">{stats.gold}</span>
        </div>
      </div>

      {/* ── top-right plate (new 1448×906, 2026-07-07): top row Housing·Food·Water + Population disc;
           bottom row Defense·Gold. Slot centres set in CSS from the owner-measured art. ── */}
      {/* population = min(Homes, Food, Water) — the LIMITING box(es) turn red (owner, 2026-07-03) */}
      <div className="hud-panel hud-right" style={{ backgroundImage: "url('/ui/hud-right.png')" }}>
        {(() => {
          const popMin = Math.min(stats.housing, stats.food, stats.water);
          const lim = (v: number): string => (v === popMin ? ' limit' : '');
          const capNote = (name: string, v: number, source: string): string =>
            `${name}: ${v} — caps population (${source})${v === popMin ? '. THE current population bottleneck — raise this to grow' : ''}`;
          return (
            <>
              <div className="hud-popstat hud-defense" title={`Defense: ${stats.defense} — your base's combat rating`}>
                <img className="hud-popstat-icon" src={ICON.defense} alt="" /><span>{stats.defense}</span>
              </div>
              <div className={`hud-popstat hud-housing${lim(stats.housing)}`} title={capNote('Housing', stats.housing, 'build dwellings')}>
                <img className="hud-popstat-icon" src={ICON.housing} alt="" /><span>{stats.housing}</span>
              </div>
              <div className={`hud-popstat hud-food${lim(stats.food)}`} title={capNote('Food', stats.food, 'build farms')}>
                <img className="hud-popstat-icon" src={ICON.food} alt="" /><span>{stats.food}</span>
              </div>
              <div className={`hud-popstat hud-water${lim(stats.water)}`} title={capNote('Water Production', stats.water, 'build Auxiliary Wells / upgrade the OASIS')}>
                <img className="hud-popstat-icon" src={ICON.water} alt="" /><span>{stats.water}</span>
              </div>
              <div className="hud-pop" title={`Population: ${stats.colonists} — always the LOWEST of Housing / Food / Water (currently ${popMin})`}>
                <img className="hud-pop-icon" src={ICON.population} alt="" />
                <span className="hud-pop-val">{stats.colonists}</span>
              </div>
              <div className="hud-popstat hud-goldstat" title={`Gold: ${stats.gold} — premium currency (chapter endings, level-ups, purchase)`}>
                <img className="hud-popstat-icon" src={ICON.gold} alt="" /><span>{stats.gold}</span>
              </div>
            </>
          );
        })()}
        <button className="hud-screw" title="Admin tools (toggle)" aria-label="Admin tools" onClick={onToggleAdmin} />
      </div>

      {/* ── economy + labour: separate lower-right stack (idle workers on top, then resources) ── */}
      <div className="hud-resources">
        <ResRow iconSrc={ICON.idle} value={stats.idle} label="Idle workers" />
        <ResRow iconSrc={ICON.biological} value={stats.biological} cap={stats.cap} label="Biological" tone="biological" />
        <ResRow iconSrc={ICON.mineral} value={stats.mineral} cap={stats.cap} label="Mineral" tone="mineral" />
        <ResRow iconSrc={ICON.mechanical} value={stats.mechanical} cap={stats.cap} label="Mechanical" tone="mechanical" />
      </div>
    </>
  );
}

/** A row in the lower-right rail: value + icon. With `cap`, also shows a fill band (amount / storage);
 *  a FULL store turns red (owner, 2026-07-03) — further gains of that resource are lost. */
function ResRow({ iconSrc, value, cap, label, tone }: { iconSrc: string; value: number; cap?: number; label: string; tone?: string }) {
  const pct = cap ? Math.max(0, Math.min(1, value / cap)) : 0;
  const full = cap != null && value >= cap;
  return (
    <div
      className={`hud-res${tone ? ` hud-res--${tone}` : ''}${full ? ' hud-res--full' : ''}`}
      title={cap != null ? `${label}: ${value} / ${cap} storage${full ? ' — FULL, further gains are lost' : ''}` : label}
    >
      <div className="hud-res-main">
        <span className="hud-res-val">{value}</span>
        <img className="hud-res-icon" src={iconSrc} alt="" />
      </div>
      {cap != null && (
        <div className="hud-res-band">
          <div className="hud-res-fill" style={{ width: `${pct * 100}%` }} />
        </div>
      )}
    </div>
  );
}

/** Resource/currency icon art (64×64, authored). Colonists keeps the emoji until it gets an icon. */
const ICON = {
  biological: '/sprites/icons/icon-resource-biological.png',
  mineral: '/sprites/icons/icon-resource-mineral.png',
  mechanical: '/sprites/icons/icon-resource-mechanical.png',
  gold: '/sprites/icons/icon-currency-gold.png',
  population: '/sprites/icons/icon-resource-population.png',
  idle: '/sprites/icons/icon-resource-idle-workers.png',
  housing: '/sprites/icons/icon-resource-housing.png',
  food: '/sprites/icons/icon-resource-food-fork-knife.png',
  water: '/sprites/icons/icon-resource-water.png',
  defense: '/sprites/icons/icon-combat-shield-swords.png',
};

function Meter({ className, icon, iconSrc, value, label }: { className: string; icon?: string; iconSrc?: string; value: string | number; label: string }) {
  return (
    <div className={`hud-meter ${className}`} title={label}>
      {iconSrc ? <img className="hud-meter-icon" src={iconSrc} alt="" /> : <span className="hud-meter-icon">{icon}</span>}
      <span className="hud-meter-val">{value}</span>
    </div>
  );
}

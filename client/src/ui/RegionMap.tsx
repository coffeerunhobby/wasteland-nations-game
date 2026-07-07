import { useEffect, useMemo, useRef, useState } from 'react';
import { WORLD_RES, cellAt, cellTerrain, localIjRelative, relativeIjToCell, type WorldCell } from '@wn/shared';
import { Window } from './Window';
import type { RaidSiteInfo } from '../engine/IsoStage';

const HEX = 96; // px lattice size (centre→vertex) of a drawn hex
const CELL_W = 166; // px between adjacent cells — INTEGER lattice → every position lands on whole pixels (crisp text)
const CELL_ROW = 144; // px between j-rows (1.5 · HEX)
/** How far the view may wander from the chart origin, in cells. H3 local-IJ stays valid roughly a
 *  base cell out (probed clean to 12+; ~25 typical), so 20 keeps a safety margin — ≈7 screens of
 *  surveyed territory with a SOLID WALL at the frontier (beyond lies the unsurveyed deep wasteland,
 *  ADR-0003 fog-of-scale). Global travel/circumnavigation is the future globe view's job; a working
 *  round-planet flat map is PARKED in docs/DESIGN/region-map-globe-panning-parked.md. */
const MAX_PAN_CELLS = 20;

/** A thing that lives on the world, addressed by its H3 cell (ADR-0003). */
interface Entity { cell: WorldCell; kind: 'home' | 'raider' | 'ruin'; name: string; thumb: string; siteId?: number; guide?: string }
const RUIN_THUMB = '/sprites/buildings/building-raider-base-rubble-4x4.png'; // a razed camp's marker

/** H3 local-IJ slot → px offset on the ideal pointy-top lattice. NOTE the convention: H3's local
 *  j-axis sits at −120° from i (the ijk cube system), NOT the +60° of textbook axial coords — see
 *  the parked-design doc's lessons before changing anything here. */
function ijToPx(i: number, j: number): { x: number; y: number } {
  return { x: CELL_W * (i - j / 2), y: -CELL_ROW * j };
}

/** Nearest lattice cell to a px offset (inverse of ijToPx, cube-rounded). */
function pxToIjRound(x: number, y: number): { i: number; j: number } {
  const jf = -y / CELL_ROW;
  const if_ = x / CELL_W + jf / 2;
  let ri = Math.round(if_), rj = Math.round(jf);
  const rk = Math.round(-if_ - jf);
  const di = Math.abs(ri - if_), dj = Math.abs(rj - jf), dk = Math.abs(rk + if_ + jf);
  if (di > dj && di > dk) ri = -rj - rk;
  else if (dj > dk) rj = -ri - rk;
  return { i: ri, j: rj };
}

/** The camera: ONE fixed CHART ORIGIN per session (its local-IJ frame lays out every cell) + the
 *  view centre's px offset within it. Panning is pure pixel arithmetic — zero jitter, exactly
 *  reversible — WALLED at the survey radius. */
interface MapView { origin: WorldCell; px: number; py: number }

/**
 * The region map (opened from the bottom-right globe) — a hex terrain board over the H3 sphere.
 * One fixed survey chart per session, anchored on your base (or wherever you recenter): panning is
 * exact pixel arithmetic within it, and a SOLID WALL at ~20 cells marks the edge of surveyed
 * territory. The failure catalogue for fancier panning models lives in ADR-0003; a fully working
 * round-planet build is parked in docs/DESIGN/region-map-globe-panning-parked.md.
 */
export function RegionMap({ playerName, sites, onClose, onAttack, onViewBase }: { playerName: string; sites: readonly RaidSiteInfo[]; onClose: () => void; onAttack?: (target: { cell: WorldCell; name: string; siteId?: number }) => void; onViewBase?: (target: { cell: WorldCell; name: string }) => void }) {
  const vp = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 960, h: 640 });
  const [view, setView] = useState<MapView>(() => ({ origin: cellAt(0, 0, WORLD_RES.site), px: 0, py: 0 })); // start over home
  const [sel, setSel] = useState<Entity | null>(null); // clicked base → its target infobox (canonical)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = vp.current;
    if (el) setDims({ w: el.clientWidth, h: el.clientHeight });
  }, []);

  // The world: your home cell + the LIVE raid sites (persisted world state — razed camps are gone,
  // respawned ones appear at their new tiles).
  const { home, entities } = useMemo(() => {
    const home = cellAt(0, 0, WORLD_RES.site);
    const at = (i: number, j: number) => relativeIjToCell(home, { i, j }) ?? home;
    const entities: Entity[] = [
      { cell: home, kind: 'home', name: playerName, thumb: '/sprites/buildings/townhall-t1.png' },
      // razed camps stay on the chart as RUIN markers (the proof of your kill); live camps are targets
      ...sites.map((s): Entity => (s.destroyed
        ? { cell: at(s.i, s.j), kind: 'ruin', name: s.name, thumb: RUIN_THUMB }
        : {
            cell: at(s.i, s.j), kind: 'raider', name: s.name, siteId: s.id,
            thumb: s.kind === 'axle' ? '/sprites/buildings/building-raider-hq-4x4.png' : '/sprites/buildings/building-raider-gas-station-2x2.png',
            guide: s.kind === 'axle' ? 'attack-axle' : 'attack-staging', // the tutorial arrows' map hooks
          })),
    ];
    return { home, entities };
  }, [playerName, sites]);

  const origin = view.origin;
  const awayFromHome = origin !== home || Math.hypot(view.px, view.py) > CELL_W / 2;

  // Drag = pure pixel arithmetic within the chart (exactly reversible), walled at the survey radius.
  const panBy = (dx: number, dy: number) => {
    setView((v) => {
      let px = v.px - dx, py = v.py - dy;
      const m = Math.hypot(px, py), lim = MAX_PAN_CELLS * CELL_W;
      if (m > lim) { px = (px / m) * lim; py = (py / m) * lim; }
      return { ...v, px, py };
    });
  };
  const onDown = (e: React.PointerEvent) => {
    // presses that start on a card / infobox / recenter button are CLICKS, not pans — capturing the
    // pointer here would retarget the click to the viewport and swallow it (real-mouse bug)
    if ((e.target as HTMLElement).closest?.('.region-target, .region-info, .region-recenter')) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
    d.x = e.clientX; d.y = e.clientY;
    panBy(dx, dy);
  };
  const onUp = (e: React.PointerEvent) => {
    const wasDrag = drag.current?.moved;
    drag.current = null;
    // a clean click on empty ground dismisses the target infobox (clicks on a card/infobox don't)
    if (!wasDrag && !(e.target as HTMLElement).closest?.('.region-target, .region-info')) setSel(null);
  };

  // the view-centre cell in chart coords — the hex window is generated around it
  const k0 = pxToIjRound(view.px, view.py);

  // The visible hex terrain field: every windowed cell wears its biome (deterministic from the H3
  // id — cellTerrain). Positions are CHART-absolute; the surface translate brings them on screen.
  const hexes = useMemo(() => {
    const out: { key: string; x: number; y: number; terrain: { id: string; name: string } }[] = [];
    const c0 = ijToPx(k0.i, k0.j);
    const jMax = Math.ceil((dims.h / 2 + 2 * HEX) / CELL_ROW) + 1;
    const iMax = Math.ceil((dims.w / 2 + CELL_W) / CELL_W) + 1;
    for (let dj = -jMax; dj <= jMax; dj++) {
      const j = k0.j + dj;
      for (let di = -iMax - Math.ceil(Math.abs(dj) / 2 + 1); di <= iMax + Math.ceil(Math.abs(dj) / 2 + 1); di++) {
        const i = k0.i + di;
        const p = ijToPx(i, j);
        if (Math.abs(p.x - c0.x) > dims.w / 2 + CELL_W || Math.abs(p.y - c0.y) > dims.h / 2 + 2 * HEX) continue;
        const cell = relativeIjToCell(origin, { i, j });
        if (!cell) continue; // beyond the chart / pentagon distortion — dark (the unsurveyed edge)
        out.push({ key: cell, x: p.x, y: p.y, terrain: cellTerrain(cell) });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, k0.i, k0.j, dims]);

  const cx = dims.w / 2, cy = dims.h / 2;

  return (
    <Window className="region-window" title="Region Map" onClose={onClose} overlay>
      <span className="region-hint">Drag to pan, Click a camp to see more details</span>
      <div className="region-viewport" ref={vp} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
          {/* whole-pixel translate + whole-pixel tile positions — fractional offsets rasterize TEXT blurry */}
          <div className="region-surface" style={{ transform: `translate(${-Math.round(view.px)}px, ${-Math.round(view.py)}px)` }}>
            {hexes.map((h) => (
              <div
                key={h.key}
                className={`region-hex t-${h.terrain.id}`}
                style={{ left: Math.round(cx + h.x - CELL_W / 2 - 1), top: Math.round(cy + h.y - HEX - 1) }}
              />
            ))}
            {entities.map((e) => {
              const rel = localIjRelative(origin, e.cell);
              if (!rel) return null; // outside this chart
              const p = ijToPx(rel.i, rel.j);
              if (Math.abs(p.x - view.px) > dims.w / 2 + 2 * CELL_W || Math.abs(p.y - view.py) > dims.h / 2 + 2 * CELL_ROW) return null;
              const style = { left: Math.round(cx + p.x), top: Math.round(cy + p.y) } as React.CSSProperties;
              return e.kind === 'home' ? (
                <div key={e.cell} className="region-camp" style={style}>
                  <img src={e.thumb} alt="" draggable={false} />
                  <span>{e.name}</span>
                </div>
              ) : e.kind === 'ruin' ? (
                <div key={e.cell} className="region-ruin" style={style} title={`${e.name} — razed by you`}>
                  <img src={e.thumb} alt="" draggable={false} />
                  <span>RAZED</span>
                </div>
              ) : (
                <button
                  key={e.cell}
                  className="region-target"
                  style={style}
                  title={e.name}
                  data-guide={e.guide}
                  onClick={() => { if (!drag.current?.moved) setSel((s) => (s?.cell === e.cell ? null : e)); }}
                >
                  <img src={e.thumb} alt="" draggable={false} />
                  <span>{e.name}</span>
                </button>
              );
            })}
            {/* target infobox (canonical): name plate · terrain · difficulty · ATTACK! (+ View
                Base once a base viewer exists — the tutorial hides it, and onViewBase is unwired today) */}
            {sel && (() => {
              const rel = localIjRelative(origin, sel.cell);
              if (!rel) return null;
              const p = ijToPx(rel.i, rel.j);
              return (
                <Window
                  className="region-info"
                  title={sel.name}
                  anchor={{ x: Math.round(cx + p.x), y: Math.round(cy + p.y - 52) }}
                >
                  <div className="region-info-terrain">{cellTerrain(sel.cell).name}</div>
                  <div className="region-info-diff">Difficulty: <b>EASY</b></div>
                  <button className="wn-button wn-warning region-attack" onClick={() => { setSel(null); onAttack?.({ cell: sel.cell, name: sel.name, ...(sel.siteId !== undefined ? { siteId: sel.siteId } : {}) }); }}>ATTACK!</button>
                  {onViewBase && (
                    <button className="wn-button wn-secondary region-view" onClick={() => { setSel(null); onViewBase({ cell: sel.cell, name: sel.name }); }}>View Base</button>
                  )}
                </Window>
              );
            })()}
          </div>
          {awayFromHome && (
            <button className="region-recenter" title="Back to your base" aria-label="Back to your base" onClick={() => setView({ origin: home, px: 0, py: 0 })}>
              <img src="/sprites/buildings/townhall-t1.png" alt="" draggable={false} />
            </button>
          )}
        </div>
    </Window>
  );
}

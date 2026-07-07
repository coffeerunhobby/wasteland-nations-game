# PARKED: Region map with global panning ("design #6" — the round-planet build)

**Status:** ✨ OURS, WORKING, parked 2026-07-02 by owner decision — the shipped region map uses the
simpler **walled survey chart** (solid wall ~20 cells around the base); this build is kept for the
day global flat-map panning is wanted again (probably alongside the globe view).

## What this build does (all verified in-browser the day it was parked)

- Pans indefinitely in any direction; **pan deviation 0px** between re-surveys (board tracks the
  finger exactly).
- **Entities rigid** (Commander↔Axle distance spread ≤1px through arbitrary pans).
- **Round trips close**: 6 screens out + exact reverse → home returns.
- **Circumnavigation**: blind westward sail → home reappears (~210 drags of 700px).
- Chart re-surveys every ~8 cells with a 180ms position **glide** (this glide is what the owner
  disliked — "fog each 8 tiles").

## The three hard-won lessons (read before touching ANY hex+sphere code)

1. **H3's local-IJ j-axis sits at −120° from i** (ijk cube convention), NOT the +60° of textbook
   axial coords. `ijToPx` must be `x = W·(i − j/2), y = −R·j`. A +60° mapping still *renders* a
   perfectly consistent board (any linear map of integers tiles cleanly) — but it scrambles the
   lattice↔geography correspondence and silently poisons every anchor walk / hop compensation /
   projection interop. This one bug caused most of the night's "impossible" behaviours.
2. **Never route PAN through a lattice frame.** The IJ frame's orientation spins ±60°+ across
   icosahedron faces (measured −38° → +89° over a 12-drag trip); any pan mapping through it makes
   loops non-closing. Pan must be north-up geography (dx→lng, dy→lat) — a conservative field.
3. **A globally seamless flat hex chart of a sphere is impossible** — the compromise must surface
   somewhere. Design #6 quarantines it into explicit re-survey moments; the walled chart quarantines
   it behind a wall. The full 6-design failure catalogue lives in ADR-0003.

## Architecture (three separated concerns)

- **Camera** = real `(lat,lng)`, panned north-up through the chart's px-per-radian scale.
- **Board** = fixed CHART: origin cell + its measured i-axis screen angle `th`; every visible cell
  laid on the ideal lattice via `localIjRelative(origin, cell)` rotated by `th` (tiles carry
  `transform: rotate(th)`; labels/entities upright). Anchor = projection of the origin's centre —
  continuous, hop-free. Cells the chart can't index fall back to pure projected positions.
- **Re-survey** = when the camera is >8 cells from the origin, re-origin onto the camera's cell;
  a ~200ms `left/top` CSS transition ("glide") masks the ≤~70px one-time settle.

## The exact source at park time

### client/src/ui/RegionMap.tsx
```tsx
import { useMemo, useRef, useState, useEffect } from 'react';
import { WORLD_RES, cellAt, cellCenter, cellTerrain, cellsWithin, localIjRelative, relativeIjToCell, type WorldCell } from '@wn/shared';
import { Window } from './Window';

const HEX = 96; // px lattice size (centre→vertex) of a drawn hex
const CELL_W = 166; // px between adjacent cells (the tile art is authored to this lattice)
const CELL_ROW = 144; // px between j-rows (1.5 · HEX)
const LAT_LIMIT = 85; // keep the camera off the exact poles (longitude math degenerates there)
const RECHART_CELLS = 8; // survey the chart forward once the camera is this many cells from its origin

/** A thing that lives on the world, addressed by its H3 cell (ADR-0003). */
interface Entity { cell: WorldCell; kind: 'home' | 'raider'; name: string; thumb: string }

/** H3 local-IJ slot → px offset on the ideal pointy-top lattice. NOTE the convention: H3's local
 *  j-axis sits at −120° from i (the ijk cube system), NOT the +60° of textbook axial coords — with
 *  the +60° mapping every cell still tiles consistently (any linear map of the integers does), but
 *  the lattice↔geography correspondence is scrambled, which silently broke every piece of geometry
 *  that touched real positions (anchor walks, hop compensation, chart drift). Verified against
 *  projected neighbour ground truth: this mapping lands within ~12px; the +60° one was 320px off
 *  one cell out. */
function ijToPx(i: number, j: number): { x: number; y: number } {
  return { x: CELL_W * (i - j / 2), y: -CELL_ROW * j };
}

const rad = (d: number): number => (d * Math.PI) / 180;
const wrapLng = (lng: number): number => ((lng + 540) % 360) - 180;

/** Angular distance (radians) + initial bearing from `a` to point `p` — standard great-circle math.
 *  RENDER-ONLY trigonometry (the no-transcendentals rule guards the combat sim, not cameras). */
function greatCircle(a: { lat: number; lng: number }, p: { lat: number; lng: number }): { d: number; brg: number } {
  const f1 = rad(a.lat), f2 = rad(p.lat), dl = rad(wrapLng(p.lng - a.lng));
  const d = Math.acos(Math.min(1, Math.max(-1, Math.sin(f1) * Math.sin(f2) + Math.cos(f1) * Math.cos(f2) * Math.cos(dl))));
  const brg = Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl));
  return { d, brg };
}

/** Azimuthal-equidistant projection around `a`: north = −y, east = +x (radian units). */
function project(a: { lat: number; lng: number }, p: { lat: number; lng: number }): { x: number; y: number } {
  const { d, brg } = greatCircle(a, p);
  return { x: d * Math.sin(brg), y: -d * Math.cos(brg) };
}

/**
 * The region map (opened from the bottom-right globe) — a hex terrain board over the H3 sphere that
 * pans indefinitely: keep dragging west and you circumnavigate back to your own base.
 *
 * FINAL DESIGN (#6 — the failure catalogue lives in ADR-0003; don't retry those):
 * - The CAMERA is a real (lat,lng); panning is pure north-up geography → conservative field, so
 *   out-and-back retraces exactly and westward panning wraps the planet.
 * - The BOARD is a fixed CHART: one origin cell whose local-IJ frame lays out every visible cell on
 *   the ideal lattice (rotated by the origin's measured i-axis angle). Within a chart there are NO
 *   per-cell hops — the anchor is a continuous projection of one fixed point → pristine tiling,
 *   pixel-smooth panning, rigid entities, by construction.
 * - Every ~8 cells of travel the chart RE-SURVEYS onto the cell under the camera (a brief fade —
 *   "recalibrating the survey" — masks the one-time frame change). All the icosahedral frame
 *   rotation pathology is confined to these explicit moments instead of being smeared over panning.
 */
export function RegionMap({ playerName, onClose, onAttack, onViewBase }: { playerName: string; onClose: () => void; onAttack?: (target: { cell: WorldCell; name: string }) => void; onViewBase?: (target: { cell: WorldCell; name: string }) => void }) {
  const vp = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 960, h: 640 });
  const [cam, setCam] = useState(() => cellCenter(cellAt(0, 0, WORLD_RES.site))); // start over home
  const [origin, setOrigin] = useState<WorldCell>(() => cellAt(0, 0, WORLD_RES.site)); // the chart origin
  const [gliding, setGliding] = useState(false); // brief position-transition after a re-survey handoff
  const [sel, setSel] = useState<Entity | null>(null); // clicked base → its target infobox
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const glideT = useRef<number | null>(null);

  useEffect(() => {
    const el = vp.current;
    if (el) setDims({ w: el.clientWidth, h: el.clientHeight });
  }, []);

  // Demo world: your home cell + a couple of raider camps at nearby cells (deterministic offsets).
  const { home, entities } = useMemo(() => {
    const home = cellAt(0, 0, WORLD_RES.site);
    const at = (i: number, j: number) => relativeIjToCell(home, { i, j }) ?? home;
    const entities: Entity[] = [
      { cell: home, kind: 'home', name: playerName, thumb: '/sprites/buildings/townhall-t1.png' },
      { cell: at(2, -1), kind: 'raider', name: "Axle's Raiders", thumb: '/sprites/buildings/building-raider-hq-4x4.png' },
      { cell: at(-2, 2), kind: 'raider', name: 'Raider Staging', thumb: '/sprites/buildings/building-raider-gas-station-2x2.png' },
    ];
    return { home, entities };
  }, [playerName]);

  // The chart's frame, measured ONCE per origin: px-per-radian scale + the i-axis screen angle.
  const chart = useMemo(() => {
    const c0 = cellCenter(origin);
    const ci = relativeIjToCell(origin, { i: 1, j: 0 });
    let S = CELL_W / 0.00614, th = 0;
    if (ci) {
      const g = greatCircle(c0, cellCenter(ci));
      if (g.d > 0) {
        S = CELL_W / g.d;
        th = Math.atan2(-Math.cos(g.brg), Math.sin(g.brg)); // where the i-axis points on screen
      }
    }
    return { c0, S, th, ct: Math.cos(th), st: Math.sin(th) };
  }, [origin]);

  // The camera cell (identity source for the visible window) + the window's cells.
  const camCell = useMemo(() => cellAt(cam.lat, cam.lng, WORLD_RES.site), [cam]);
  const ring = useMemo(() => {
    const cells = cellsWithin(camCell, 6);
    return cells.map((cell) => ({ cell, terrain: cellTerrain(cell) }));
  }, [camCell]);

  // Anchor = the chart origin's projected position — a CONTINUOUS function of the camera (no hops).
  const q = project(cam, chart.c0);
  const anchorPx = { x: q.x * chart.S, y: q.y * chart.S };
  const place = (cell: WorldCell): { x: number; y: number } | null => {
    const rel = localIjRelative(origin, cell);
    if (!rel) {
      // The chart can't index this cell (face-boundary origins fail in some directions — half the
      // window went dark-brown holes without this). Fall back to the cell's PURE projected position:
      // slightly off-lattice in distorted zones, but terrain beats holes.
      const g = project(cam, cellCenter(cell));
      return { x: g.x * chart.S, y: g.y * chart.S };
    }
    const p = ijToPx(rel.i, rel.j);
    return { x: anchorPx.x + p.x * chart.ct - p.y * chart.st, y: anchorPx.y + p.x * chart.st + p.y * chart.ct };
  };

  // Re-survey the chart once the camera has travelled far enough from its origin — this is the one
  // moment the icosahedral frame rotation is allowed to happen. Post j-axis fix the handoff shift is
  // a few px, so it runs instantly (an earlier build veiled it behind a fade — no longer needed).
  useEffect(() => {
    if (camCell === origin) return;
    const rel = localIjRelative(origin, camCell);
    const dist = rel ? (Math.abs(rel.i) + Math.abs(rel.j) + Math.abs(rel.i + rel.j)) / 2 : Infinity;
    if (dist <= RECHART_CELLS) return;
    setOrigin(camCell);
    setGliding(true); // the handoff shifts tiles by up to ~70px once — glide them there instead of snapping
    if (glideT.current) window.clearTimeout(glideT.current);
    glideT.current = window.setTimeout(() => setGliding(false), 200);
  }, [camCell, origin]);
  useEffect(() => () => { if (glideT.current) window.clearTimeout(glideT.current); }, []);

  // Pan: pure north-up geography through the CHART's scale (fixed per chart → in-chart trips retrace
  // exactly; the world wraps because lng wraps).
  const panBy = (dx: number, dy: number) => {
    setCam((c) => {
      const lat = Math.max(-LAT_LIMIT, Math.min(LAT_LIMIT, c.lat + ((dy / chart.S) * 180) / Math.PI));
      const lng = wrapLng(c.lng - (((dx / chart.S) * 180) / Math.PI) / Math.max(0.2, Math.cos(rad(lat))));
      return { lat, lng };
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

  const recenter = () => {
    setOrigin(home);
    setCam(cellCenter(home));
  };

  const awayFromHome = camCell !== home || Math.hypot(anchorPx.x, anchorPx.y) > CELL_W / 2 || origin !== home;

  const cx = dims.w / 2, cy = dims.h / 2;
  const inWindow = (p: { x: number; y: number }, m: number) => Math.abs(p.x) < dims.w / 2 + m && Math.abs(p.y) < dims.h / 2 + m;

  const slots: { cell: WorldCell; terrain: { id: string; name: string }; x: number; y: number }[] = [];
  for (const r of ring) {
    const p = place(r.cell);
    if (p && inWindow(p, CELL_W)) slots.push({ cell: r.cell, terrain: r.terrain, x: p.x, y: p.y });
  }

  return (
    <Window className="region-window" title="Region Map" onClose={onClose} overlay>
      <span className="region-hint">Drag to pan, Click a camp to see more details</span>
      <div className="region-viewport" ref={vp} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
          <div className={`region-surface${gliding ? ' gliding' : ''}`}>
            {slots.map((s) => (
              <div
                key={s.cell}
                className={`region-hex t-${s.terrain.id}`}
                style={{ left: Math.round(cx + s.x - CELL_W / 2 - 1), top: Math.round(cy + s.y - HEX - 1), transform: `rotate(${chart.th}rad)` }}
              />
            ))}
            {entities.map((e) => {
              const p = place(e.cell); // entities sit on their cell's slot, aligned with its tile
              if (!p || !inWindow(p, 2 * CELL_W)) return null;
              const style = { left: Math.round(cx + p.x), top: Math.round(cy + p.y) } as React.CSSProperties;
              return e.kind === 'home' ? (
                <div key={e.cell} className="region-camp" style={style}>
                  <img src={e.thumb} alt="" draggable={false} />
                  <span>{e.name}</span>
                </div>
              ) : (
                <button
                  key={e.cell}
                  className="region-target"
                  style={style}
                  title={e.name}
                  onClick={() => { if (!drag.current?.moved) setSel((s) => (s?.cell === e.cell ? null : e)); }}
                >
                  <img src={e.thumb} alt="" draggable={false} />
                  <span>{e.name}</span>
                </button>
              );
            })}
            {/* target infobox: name plate · terrain · difficulty · ATTACK! (+ View
                Base once a base viewer exists — the tutorial hides it, and onViewBase is unwired today) */}
            {sel && (() => {
              const p = place(sel.cell);
              if (!p || !inWindow(p, 2 * CELL_W)) return null;
              return (
                <Window
                  className="region-info"
                  title={sel.name}
                  anchor={{ x: Math.round(cx + p.x), y: Math.round(cy + p.y - 52) }}
                >
                  <div className="region-info-terrain">{cellTerrain(sel.cell).name}</div>
                  <div className="region-info-diff">Difficulty: <b>EASY</b></div>
                  <button className="region-attack" onClick={() => { setSel(null); onAttack?.({ cell: sel.cell, name: sel.name }); }}>ATTACK!</button>
                  {onViewBase && (
                    <button className="region-view" onClick={() => { setSel(null); onViewBase({ cell: sel.cell, name: sel.name }); }}>View Base</button>
                  )}
                </Window>
              );
            })()}
          </div>
          {awayFromHome && (
            <button className="region-recenter" title="Back to your base" aria-label="Back to your base" onClick={recenter}>
              <img src="/sprites/buildings/townhall-t1.png" alt="" draggable={false} />
            </button>
          )}
        </div>
    </Window>
  );
}
```

### styles.css — the glide rule that goes with it
```css
.region-surface.gliding .region-hex,
.region-surface.gliding .region-camp,
.region-surface.gliding .region-target {
  transition: left 0.18s ease, top 0.18s ease;
}
```

## To restore
Drop the source above back into `client/src/ui/RegionMap.tsx`, re-add the glide CSS, done — it has
no other dependencies beyond `@wn/shared` world helpers (`cellAt/cellCenter/cellTerrain/cellsWithin/
localIjRelative/relativeIjToCell`).

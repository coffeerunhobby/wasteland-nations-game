import { HALF_W, HALF_H } from '@wn/shared';

/**
 * THE CAMERA RULESET — one rule for EVERY isometric screen (town, raid, defend, and whatever comes
 * next). Spec: isometric-rendering.md §Camera. The owner should never have to re-specify panning or
 * zoom per screen (2026-07-03) — a new stage imports this and gets the standard feel:
 *
 * - **Zoom**: cursor-anchored wheel, ×1.1 per notch, bounds [MIN_ZOOM 0.5, MAX_ZOOM 1] — the max is
 *   native 1:1 pixels (no upscale blur). Cinematic writes (intro focus glides) may exceed it; the
 *   bounds govern PLAYER input.
 * - **Pan**: the viewport is WALLED inside the play diamond's bounding box expanded by PAN_HEADROOM
 *   cells of fog — you can peek a little into the dead city but never reach past the field. If the
 *   walled box is narrower than the viewport on an axis (zoomed far out), the camera centres on it.
 */
export interface Cam {
  x: number;
  y: number;
  zoom: number;
}
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 1; // native 1:1 — zooming past this upscales (blur); raise only on purpose
export const PAN_HEADROOM = 3.5; // cells of fog you may pan past the play edge before the wall

/** Wall the camera per the ruleset (mutates cam.x/cam.y). Call after EVERY camera write — drag,
 *  wheel, centre, and each cinematic-glide step — so no screen can wander off the field. */
export function clampCam(cam: Cam, viewW: number, viewH: number, cols: number, rows: number): void {
  const z = cam.zoom;
  // play-diamond world bbox, expanded outward by PAN_HEADROOM cells (HALF_W/HALF_H px per cell)
  const axMin = -rows * HALF_W - PAN_HEADROOM * HALF_W;
  const axMax = cols * HALF_W + PAN_HEADROOM * HALF_W;
  const ayMin = -PAN_HEADROOM * HALF_H;
  const ayMax = (cols + rows) * HALF_H + PAN_HEADROOM * HALF_H;
  const clampAxis = (cam0: number, screen: number, lo: number, hi: number): number => {
    const loCam = screen - hi * z; // cam value that puts the box's far edge at the screen's far edge
    const hiCam = -lo * z; //          cam value that puts the box's near edge at the screen's near edge
    return loCam > hiCam ? (loCam + hiCam) / 2 : Math.min(hiCam, Math.max(loCam, cam0));
  };
  cam.x = clampAxis(cam.x, viewW, axMin, axMax);
  cam.y = clampAxis(cam.y, viewH, ayMin, ayMax);
}

/** Cursor-anchored wheel zoom within the ruleset's bounds (the world point under the mouse stays
 *  fixed). Returns true when the zoom changed — the caller cancels any cinematic glide, re-clamps,
 *  and re-applies. `originX/Y` = the canvas's client offset (0 for a fullscreen stage). */
export function wheelZoom(cam: Cam, e: WheelEvent, originX = 0, originY = 0): boolean {
  const f = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * f));
  if (next === cam.zoom) return false;
  const px = e.clientX - originX;
  const py = e.clientY - originY;
  const wx = (px - cam.x) / cam.zoom;
  const wy = (py - cam.y) / cam.zoom;
  cam.zoom = next;
  cam.x = px - wx * next;
  cam.y = py - wy * next;
  return true;
}

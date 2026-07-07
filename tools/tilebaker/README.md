# tilebaker — ground texture tools

Offline helpers for the ground. Current ground approach is **single dirt + procedural variation**
(not tiles): one flat, self-seamless dirt base tile, with debris and detail generated procedurally
per world-cell at load in [`client/src/engine/GroundLayer.ts`](../../client/src/engine/GroundLayer.ts).

## Scripts (operate on raw RGBA; use ffmpeg to decode/encode PNG around them)

- **`demagenta.mjs`** — key a magenta-background source PNG to straight-alpha RGBA (despills the
  pink fringe). Used to turn `requests/source-resources/*-source.png` into clean masters
  (`requests/source-resources/masters/`).
- **`seamtile.mjs`** — make a single diamond tile **self-seamless** via *stochastic edge-pairing*:
  each edge-band pixel and its lattice partner are both set to one hash-chosen member → identical
  edges, **no blur** (grain preserved). This is how `ground-dirt.png` is made seamless.
- **`road-iso-bake.mjs`** — bake the cobblestone iso **road autotile** set from 4 authored top-down
  pieces (`assets/art-reference/road-{1,2,3,4}.png`). Rotates each in top-down space for every
  orientation, then maps the square cell → a 2:1 iso diamond (rotate 45° + squash Y), and keys each
  tile by the directions it connects. Outputs the 11 connected pieces to
  `client/public/sprites/terrain/road-iso/m{mask}.png`. Self-contained (own PNG decode/encode; no
  ffmpeg). See the road section in [`docs/MECHANICS/isometric-rendering.md`](../../docs/MECHANICS/isometric-rendering.md).

## Rebuilding `ground-dirt.png`

1. `demagenta.mjs` a source → master (RGBA).
2. Downscale the master to 128×64 (alpha-aware; ignore transparent pixels so no black rim).
3. `seamtile.mjs` → self-seamless.
4. Flatten contrast toward the mean (~0.45) so the single-tile repeat is invisible.
5. Hard-or-soft alpha; install to `client/public/sprites/terrain/ground-dirt.png` (the app
   background is set dirt-toned so any sub-pixel seam shows dirt, not black).

> Legacy corner/Wang cut-and-reassemble tooling was removed — that approach repeated or looked
> patchy; the single-dirt + procedural-debris approach replaced it.

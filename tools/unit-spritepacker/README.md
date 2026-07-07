# unit-spritepacker

Assemble + validate an **8-direction unit-sprite atlas** for the engine. This is the deterministic
*packing + validation* half of the unit-sprite pipeline — see the full design in
[`../../docs/MECHANICS/unit-sprites.md`](../../docs/MECHANICS/unit-sprites.md).

It does **not** draw or render characters. It takes per-direction, per-stance frames (from a 3D
render, AI per-direction stills, or the built-in dummy generator) and lays them into the exact atlas
[`CharacterSheet.ts`](../../client/src/engine/CharacterSheet.ts) loads, then emits a contact sheet so
you can eyeball registration, alpha, and facing before shipping the art.

## Engine contract (the target)

- atlas **4096×1024**, RGBA straight (non-premultiplied) alpha, no matte/chroma
- cell **128×128** → **32 cols × 8 rows**
- rows = facing, octant order **E SE S SW W NW N NE** (row 0 = facing screen-East)
- cols = stances concatenated: **idle 0–3, run 4–11** (extends rightward as stances are added)
- ground-contact (feet) at **(64, 92)** in every cell — keep identical across frames or it "swims"

## Setup

```
py -m pip install -r requirements.txt      # just Pillow (tkinter ships with Python)
```

## GUI — Unit Sprite Studio (`unit_studio.py`)

A desktop UI to **load frames (e.g. image-generated frames), preview the packed result, scrub/play
the animation, and zoom in** — then export the atlas. The preview uses the same `build_atlas`, so
what you see is what the engine renders.

```
py unit_studio.py                  # or:  py unit_studio.py --frames ./frames
```

- **Open frames… / New folder…** — point at a frames folder (the layout below), or start an empty one.
- **Direction compass** (8 buttons) + **stance** (idle/run) — pick which animation to view.
- **frame slider** — scrub; **▶ Play** + **fps** — loop the cycle; **zoom ×** — magnify (nearest-
  neighbour) to inspect pixels. **foot crosshair / cell grid** toggles overlay the (64,92) anchor.
- **Set frame from image…** — drop a generated image straight into the *current* slot
  (stance + compass dir + frame). With `align = feet` it auto-registers, so generated frames of any
  size/crop snap their feet to (64,92). This lets you assemble a whole sheet without touching files.
- **Export atlas…** — writes the 4096×1024 PNG.

> Heads-up on AI frames: a generator won't hold the character perfectly consistent across 8 dirs × N
> frames, so expect some swim/jitter — this UI is the fast way to *see* that and decide what's good
> enough vs. what needs a proper render. (Background in [`unit-sprites.md`](../../docs/MECHANICS/unit-sprites.md).)

## Usage

```
# 1. (optional) write testable placeholder frames to prove the layout
py pack_unit_atlas.py dummy   ./frames

# 2. pack frames into the atlas (+ a validation contact sheet)
py pack_unit_atlas.py pack    ./frames  ./survivor-iso-8dir.png --align none --contact
```

### Supersampled paint-over (recommended for real units)

Render + pack at **4×** so the 2D paint-over has real pixels, then downsample the *painted* sheet to
the 128px engine atlas (downscaling crisp paint beats painting into 128px):

```
# render 4× (renderer): --size 512   →   pack at 512px cells → 16384×4096 base for the paint-over
py pack_unit_atlas.py pack       ./frames  ./unit-x-atlas-base.png --cell 512 --contact

# after the paint-over returns the painted 16384×4096 sheet, downsample to the engine 4096×1024:
py pack_unit_atlas.py downscale  ./unit-x-atlas.painted.png  ./unit-x-atlas.png --contact
```

`--cell` scales the whole grid (atlas size + the (0.5,0.72) feet anchor) together, so feet land on
(256,368) at 512px and map back to (64,92) after `downscale`. Input frames live at
`**<frames>/<stance>/<DIR>/<NN>.png**` — e.g. `frames/run/SE/03.png`.
`<DIR>` ∈ `E SE S SW W NW N NE`; `<NN>` is the zero-padded frame index within the stance.

### `--align` — how each frame is registered into its cell

- `none` — frames are **already 128×128 and registered** (a proper render with a fixed ground origin
  → feet at (64,92)). Tiled as-is. **Use this for clean animation** (no per-frame re-alignment, so no
  swim).
- `feet` (default) — maps each frame's **alpha-bbox bottom-centre to (64,92)**. Convenient for
  arbitrary-size crops, but on a walk cycle a raised foot shifts the bbox bottom and the body can
  jitter vertically. Good for stills; for run cycles prefer `none` with pre-registered renders.

### Validation contact sheet (`--contact`)

Writes `<out>.contact.png`: the atlas on a checkerboard with a per-cell grid, the **(64,92) foot
crosshair** in every cell, **row labels** (E…NE) and **column labels** (`i0…`, `r0…`). Open it to
confirm consistent feet, clean alpha, and that each row faces the labelled direction. Then do the
in-engine **walk-circle** test (spawn a unit, path it in a circle) — with correctly-authored art you
can set `FACING_OFFSET = 0` in `Unit.ts`.

## Blender render step (`render_unit_blender.py`)

The recommended frame source. An orthographic camera orbits a rigged character at `--elevation`
(default 30° = the 2:1 dimetric angle) in 45° steps for the 8 facings, rendering idle/run to this
tool's exact input layout. Run it **through Blender**, not plain python:

```
# real model (feet at world origin, facing +Y), idle on frames 1-4, run on 5-12:
blender model.blend --background --python render_unit_blender.py -- --out ./frames --idle 1:4 --run 5:12

# self-test with a built-in stand-in figure (no model needed) — proves the whole chain:
blender --background --python render_unit_blender.py -- --test --out ./frames --idle 1:4 --run 1:8
```

Animation ranges accept `a:b` (every frame) or `a:b:n` (sample n evenly) — e.g. `--run 1:24:8` grabs
8 frames from a 24-frame loop, so the animation source can be authored at natural length and the
engine still gets its 4 idle / 8 run.

`--yaw0` sets the azimuth that reads as **East (row 0)** — tune it against the in-engine walk-circle so
the rendered facing matches, then set `FACING_OFFSET = 0` in `Unit.ts`. Feet land near the frame
bottom; pack with `--align feet`. Verified working with **Blender 5.1** (`--test` → 96 frames → atlas).

What still needs a human/3D step is only the **model** (mesh · rig · clothing · texture · the
idle/run animation). Fastest start: import a **pre-rigged base** (Mixamo gives a free auto-rig +
idle/run clips), dress it for the wasteland, then this render→pack chain is fully automated. A pure
image-gen pass is **not** a reliable source — it drifts across the 8 dirs × N frames.

## Gotchas (Blender 5.x + Mixamo) — recorded so we don't rediscover them

- **Slotted actions (Blender 4.4+/5.x).** The animation data model changed ("Baklava"): an `Action`
  **no longer has `.fcurves`** — its curves live under
  `action.layers[].strips[].channelbags[].fcurves`. `build_scout_mixamo.py` reads them via a small
  `_fcurves(act)` shim (returns `.fcurves` if present, else walks the new path). Any script that
  iterates fcurves must do the same, or it throws `'Action' object has no attribute 'fcurves'`.
- **Mixamo bone-namespace varies per export.** Some clips come in as `mixamorig:`, others as
  `mixamorig9:` / `mixamorigN:` (the "Leonard" walk/lever/idle clips were `mixamorig9:`). The kitbash
  `dress()` hard-codes `mixamorig:` bone names, so `build_scout_mixamo.py` **normalizes any
  `mixamorigN:` → `mixamorig:`** right after import — across **bones + vertex groups + action curves
  together** (rename all three or the deform/motion breaks). Symptom if you skip it: `dressed: 0
  kitbash pieces` (an undressed figure) even though the motion looks fine.
- **Single character per source.** `build_scout_mixamo.py` *copies actions onto the base rig* — it
  does **not** retarget across skeletons. Every clip (idle/run/work/attack) must be the **same Mixamo
  character**, or the motion distorts (e.g. splayed arms) because the rest poses differ. Need a clip
  the character doesn't have (e.g. an idle)? Export it from that *same* character.

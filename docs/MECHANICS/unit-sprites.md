# Unit Sprites — 8-direction production system (spec)

**Status:** ✨ OURS. The engine-side atlas contract is implemented by
[`client/src/engine/CharacterSheet.ts`](../../client/src/engine/CharacterSheet.ts) +
[`Unit.ts`](../../client/src/engine/Unit.ts); this doc adds the **production pipeline** that fills it.

## Why not "AI draws the sheet"

A single image-gen pass cannot hold a character **consistent across 8 directions × N animation
frames** — the body, outfit, and foot position drift frame-to-frame and angle-to-angle ("swim").
Alpha is *not* the hard part (PNG RGBA is trivial); **registration + consistency** are. So AI is used
for the **concept only**; the animated sheet comes from one rigged source rendered to all angles.

## The atlas contract (engine-side — already wired)

- **Sheet:** one PNG, **4096×1024**, RGBA **straight (non-premultiplied) alpha**, sRGB. No matte, no
  chroma, no background. Decoded nearest-neighbour (pixel-art crisp).
- **Grid:** **128×128** cells → **32 columns × 8 rows**.
- **Rows = facing**, in screen-octant order: `0=E 1=SE 2=S 3=SW 4=W 5=NW 6=N 7=NE`.
- **Columns = stances concatenated:** `idle` 0–3 (4 frames), `run` 4–11 (8 frames), `work` 12–17
  (6 frames, colonist kneel-work); reserved next: melee / block / hit / cast / bow. (`STANCES` in
  `CharacterSheet.ts` is the source of truth.)
- **Registration (critical):** in every cell the **ground-contact point (feet) sits at (64, 92)** —
  horizontally centred, 72% down — matching the sprite anchor `(0.5, 0.72)` in `Unit.ts`. This MUST
  be identical across all frames/directions or the unit swims as it animates.
- **No baked floor shadow / AO-on-ground** — the engine draws the contact shadow separately.

### Facing convention — pin it or the unit moonwalks

Row 0 is **the character facing screen-East** (toward the lower-right / the E diamond tip); each row
faces its own screen direction. The placeholder hero is authored *reversed*, so the engine currently
adds `FACING_OFFSET = 4` (180°) in `Unit.ts` to compensate. **Real art authored to this convention
lets us set `FACING_OFFSET = 0`** — do that when the first real sheet lands, and verify with the
walk-circle test below.

## The pipeline (rig → render → pack @4× → paint-over → downsample → install)

1. **Concept (AI ok).** One survivor: wasteland clothes, strong readable silhouette, dark body + small
   warm/rust accents, no fantasy proportions. AI gives a front/¾ concept + palette — a *reference*,
   not a frame. Aesthetic north star: [`../ART-DIRECTION.md`](../ART-DIRECTION.md).
2. **Rig one source.** A low-poly humanoid, rigged, with `idle` + `run` cycles authored. The rig is
   reused for every unit (swap outfit/texture/props), so this cost is paid once. (3D in Blender is the
   reference path — same method FLARE/Bellanger used for the placeholder; a 2D skeletal rig only gives
   one angle cleanly, so it's not suitable for 8-way.)
   **Fastest start: don't model/rig from scratch — import a pre-rigged base.** A Mixamo humanoid
   (free auto-rig + ready idle/run/attack clips) or a low-poly asset gets you straight to "dress +
   retexture for the wasteland," skipping the hardest parts (skeleton + animation authoring). What
   genuinely needs a human/3D step is the **model + clothing silhouette**; the render and pack are
   automatable (a Blender `bpy` script feeding `tools/unit-spritepacker`). *Blender must be installed —
   it currently is not on the dev box.*
3. **Render rig (the deterministic part).** Implemented + verified (Blender 5.1):
   [`tools/unit-spritepacker/render_unit_blender.py`](../../tools/unit-spritepacker/render_unit_blender.py)
   (`--test` renders a stand-in figure → 96 frames → atlas, no model needed).
   - **Orthographic** camera. Render the **8 yaw angles** 45° apart; map yaw→row so **row 0 faces E**.
   - Elevation: render at a clean pitch, then **squash output vertically so a flat ground square reads
     2:1** — this guarantees the tile math regardless of the exact camera angle (don't chase 26.57°).
   - **Fixed ground plane + fixed character origin** so feet land on the same pixel every frame → the
     (64, 92) registration above. Transparent background, alpha out, no ground shadow.
4. **Pack — at SUPERSAMPLED resolution.** Each frame → one cell at its (row, col); concatenate stances
   along the columns → the **base atlas**. **Render + pack at 4× (`--size 512` → `pack --cell 512`),
   giving a 16384×4096 base** with 512px cells, *not* the 128px engine size. The point: the paint-over
   gets real pixels to work in, then the **painted** sheet is downsampled to 128 (downsampling crisp
   painted detail beats painting into 128px directly). The render+pack guarantees the hard part (8-dir
   consistency, animation, registration, lighting); it reads as stylized low-poly until painted. Feet
   land at the cell's `(0.5, 0.72)` spot at every res — `(64,92)` at 128, `(256,368)` at 512.
5. **Paint-over (2D art pass) — the quality step, on the hi-res base.** The art pass takes the
   **supersampled** base (512px cells) and paints/enhances it in 2D (grime, fabric/leather texture,
   edge detail, the concept's character) to lift it past the kitbash ceiling. The base provides
   structure; the paint-over provides art quality. **Hard contract — what the paint-over MUST preserve**
   so the engine stays correct (stated at the base's own resolution):
   - the **32 cols × 8 rows cell grid** at the base's size (e.g. 16384×4096, 512px cells) — never
     resize/reflow the sheet or change the cell count;
   - each figure's **silhouette + position within its cell** (feet stay on the cell's `(0.5, 0.72)`
     point — `(256, 368)` at 512px) — don't shift, rotate, or rescale the figure, or facing/anchor break;
   - **straight RGBA alpha**, transparent outside the figure — no matte, no background;
   - the **row = facing** and **column = stance frame** assignments (don't reorder).
   Practically a structure-preserving pass (low-denoise img2img / paint-on-top), per cell or whole sheet.
   The art pass returns the painted hi-res `<unit>-atlas.png` at the **same dimensions** it received.
6. **Downsample → validate → install.**
   - **Downsample:** `pack_unit_atlas.py downscale <painted-hi-res>.png <unit>-atlas.png` (Lanczos)
     scales the whole sheet uniformly to the **4096×1024 / 128px engine atlas** — grid + (64,92) feet
     preserved automatically. This 128px result is what ships to `client/public/sprites/units/`.
   - **Contact sheet:** all 8 rows × all stance frames on a checker, to eyeball drift/alpha (run it on
     the downsampled atlas — confirm feet still land on (64,92) and alpha is clean).
   - **In-engine walk-circle:** spawn a unit, path it in a circle; confirm facing matches heading, feet
     don't swim, and the silhouette reads at 1× zoom.

## Stopgap (if no 3D yet)

2D per-direction via pose-controlled gen (ControlNet/OpenPose, 8 fixed skeletons, a fixed character
via LoRA/IP-Adapter) can produce a passable **idle** set, but **run cycles jitter** — frames won't be
temporally coherent. Acceptable only as idle-only placeholder; plan to replace the motion with a
render. Don't ship a jittery run.

## Division of labour

**The art side owns both ends:** the **concept/brief** (step 1) and the **paint-over** of the rendered
base atlas (step 5) — the visual identity and the final quality. **The engine/tooling side owns the
structured middle:** build/recolour/dress the rig, render the 8 directions, pack, install, and the
engine contract (`tools/unit-spritepacker/`). The handed-over base atlas is *consistent but rough*; the
paint pass makes it *look good*; the result is packed back into the engine.

## Source `.blend` contract (for the model author)

For a `.blend` to render correctly with no rework it must satisfy: For a `.blend` to render correctly with no rework it must satisfy:

- **One humanoid armature**, single character.
- **Origin & ground:** feet/root at **world origin (0,0,0)**, standing on z=0. No ground geometry that
  *renders* (set `hide_render` on any posing floor) — film is transparent, no baked floor shadow/AO.
- **Scale:** roughly **1.8 BU tall** (1 BU ≈ 1 m). The render defaults (`--scale 2.4`, `--target-z 0.95`)
  frame an ~1.8 BU figure; off-scale is just a `--scale` tweak.
- **Facing:** the character faces **+Y** consistently in both clips. The render orbits the *camera*
  (the model doesn't turn); `--yaw0` is tuned once so row 0 reads as East, then `FACING_OFFSET = 0`.
- **Animations:** an **idle loop** and a **run loop**. Give me each loop's frame range — I sample
  **4 idle / 8 run** evenly (`--idle a:b:4 --run a:b:8`). Run must be **in-place** (no forward root
  translation) and the body's horizontal centre stable across the cycle, or it swims.
- **Materials:** must read at tiny scale — strong value contrast, dark body + small rationed accents
  (per [`../ART-DIRECTION.md`](../ART-DIRECTION.md)). Final render uses `--engine BLENDER_EEVEE_NEXT`
  (workbench is the fast flat preview).
- **Later:** weapon/tool attach points as empties (rifle, shovel, hammer, spear…) for variants.

First model (art author's call on the look): **`survivor-worker-t1.blend`** — a thin, tired colonist:
heavy boots, patched work pants, dark undershirt, torn olive-grey coat/poncho, small backpack,
cloth scarf, fingerless gloves, tool belt. "Hungry survivor repairing a town," not a soldier. Fastest
build: import a pre-rigged base (Mixamo) + kitbash the clothing, rather than modelling from scratch.

## First deliverable

One survivor, **idle + run, 8 directions**, packed to the 4096×1024 contract above. Shipped as
`client/public/sprites/units/unit-survivor-worker-t1.png` (the colonist the town renders); the Scout
is `unit-scout-t1.png`. Request lines live in [`../../requests/TODO.md`](../../requests/TODO.md).

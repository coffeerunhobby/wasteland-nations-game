# Art Direction — the visual north star

**Status:** ✅ Canonical reference on disk: **`assets/art-reference/mood-board-01.webp`** (1280×896).
Palette below is **measured from it**, not guessed. All art points here.

> This is the **aesthetic** contract (mood, palette, feel). The **technical** contract (128×64
> isometric projection, anchor math, file format) lives in the art-handoff GLOBAL ART SPEC and is
> unchanged. Art production follows both.

## The north star (one paragraph)

A **grim isometric strategy board built from desaturated photographic ruins.** The board reads as
a chess set of human industrial collapse: each tile a near-monochrome slice of **post-industrial
decay** — dead factories, smokestacks, demolished concrete, overgrown lots, ash, slush and slate
skies. Pieces (units/structures) sit on it as **dark, sculptural, cast-iron / stone forms** —
heavy, near-black, oppressive. The world is overwhelmingly **cold, low-saturation grey-olive**,
lit flat and bleak, with a heavy vignette. Colour is **rationed**: only a few elements — a stray
**mustard-yellow vehicle**, an amber marker — are allowed any warmth, and they pull the eye
exactly because everything else is grey. Mood: heavy survival-strategy; melancholic, industrial,
ruined — readable like a tabletop war board.

## Key visual characteristics (from the mood board)

1. **Terrain = desaturated photoreal industrial ruin**, not flat painted texture and **not sunny
   desert**. Cracked concrete, ash, rusted steel, overgrown rubble, snow/slush, grey water.
2. **Near-monochrome with rationed accents.** 95% cold greys/olives/charcoal; <5% warm (mustard
   yellow / amber), used only on focal elements.
3. **Units as dark sculptural pieces** — cast-iron / weathered-stone chess-piece silhouettes,
   near-black with subtle top highlights. Strong, simple, readable shapes.
4. **Vehicles are first-class** (matches the vehicle pillar) — small, muted, period microcars /
   vans / sedans; one or two carry the warm accent.
5. **Flat bleak lighting + heavy vignette.** Cold ambient, low contrast within the field, darkness
   creeping in at the edges.
6. **Tabletop readability.** Despite photoreal tiles, silhouettes stay clear at play scale.

## Palette (measured from `mood-board-01.webp`)

**Measured facts:** overall average **`rgb(59,60,54)`** (dark, low-key, faint olive: G≈R>B) ·
**~54%** of pixels are near-greyscale (sat <12%) · **<1%** of the image is warm accent · heavy
vignette darkens the edges. It is a **dark, near-monochrome** board, not a mid-grey one.

| Role | Direction | Hex |
|---|---|---|
| Shadow / pieces / vignette | near-black iron/stone | `#181818` `#262626` |
| Ground — dominant | charcoal slate (most of the board) | `#303030` `#484848` `#5a5a5a` |
| Ground — olive mids | grey with a green bias | `#484830` `#606048` |
| Overgrowth | muted green-grey | `#304830` `#486048` |
| Concrete / cold highlight (sparing) | pale desaturated grey | `#7a7f7c` `#8a8f8c` |
| Rust / dirt (sparing) | muted oxide | `#5a4a38` |
| **Accent (<1% of frame!)** | **mustard yellow / amber** — focal vehicles, markers, selection | `#c9a23a` `#d8932e` |

**Saturation & key discipline:** the field is **dark, cold, near-monochrome**. Warm accents are
*rare and meaningful* (under ~1% of any scene). When in doubt, go greyer and darker.

## Do / Don't

- ✅ Cold desaturated grey-olive industrial ruin; near-black sculptural pieces; rationed mustard
  accents; bleak flat light + vignette; clear silhouettes.
- ✅ Match the mood board above all.
- ❌ **Warm sunny desert / sand as the dominant tone** (this supersedes the earlier "desert"
  framing — the direction is cold grey industrial ruin).
- ❌ Saturated or cheerful colour; busy detail that breaks board readability; inconsistent light;
  per-asset style drift.

## Implication for assets already made

`tile-ground-desert-01.png` (installed) averages ~`rgb(101,93,71)` — **too warm and too light**
vs. the board's `rgb(59,60,54)` dark olive-grey. **Geometry is correct and seamless**; only the
**tone** is off. Target re-grade: desaturate, shift hue cool/olive, and **darken** toward the
measured palette. A mechanical colour-grade does it (no re-authoring). See
[`../requests/TODO.md`](../requests/TODO.md).

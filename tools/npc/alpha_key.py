#!/usr/bin/env python3
"""NPC video → transparent WebM: key a black-background character clip to real alpha.

    Usage:  py tools/npc/alpha_key.py "assets/Ashlen Rose/moving.mp4" ashlen-rose [--height 512]

Pipeline (per frame):
  1. decode with the bundled imageio-ffmpeg, downscale to --height,
  2. black out the watermark corner (bottom-right box) so it belongs to the background,
  3. FLOOD-KEY: label the dark (< threshold) regions; only components touching the frame
     border become transparent — dark pixels INSIDE the silhouette (hair, armor, guns) stay
     opaque. This is what a naive luma-key gets wrong.
  4. feather the matte 1 px so edges sit soft on any backdrop.

Outputs, next to nothing in size:
  client/public/npc/<name>.webm   VP9 + alpha (yuva420p), 24 fps loop
  client/public/npc/<name>.png    first-frame RGBA poster (fallback / <video poster>)

Needs: py -m pip install --user numpy scipy imageio-ffmpeg   (Pillow for the poster)
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "client" / "public" / "npc"
DARK = 22          # CORE background: below this (and border-connected) is definitely bg
GLOW = 54          # glow ceiling: bg may EXPAND into pixels below this…
GLOW_REACH = 5     # …but only this many px inward (eats the halo ring, never deep into dark cloth)
WATERMARK = (0.80, 0.945)  # blacken right/below these frame fractions — JUST the Vidu AI corner
# (0.62/0.93 was greedy and clipped Ethan's left boot toe; the logo sits ~x>0.85, y>0.955)
FPS = 24


def ffmpeg() -> str:
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def extract_frames(src: Path, height: int, tmp: Path) -> list[Path]:
    subprocess.run(
        [ffmpeg(), "-hide_banner", "-loglevel", "error", "-i", str(src),
         "-vf", f"scale=-2:{height}", str(tmp / "f%04d.png")],
        check=True,
    )
    return sorted(tmp.glob("f*.png"))


_AI_SESSION = None


def key_frame_ai(path: Path) -> np.ndarray:
    """AI matting (rembg / U²-Net) — for clips whose character darks overlap the background glow
    (a luma matte can't separate those). Slower (~1 s/frame CPU) but silhouette-accurate."""
    global _AI_SESSION
    from rembg import new_session, remove

    if _AI_SESSION is None:
        _AI_SESSION = new_session("u2net")
    img = Image.open(path).convert("RGB")
    rgb = np.asarray(img, dtype=np.uint8).copy()
    h, w = rgb.shape[:2]
    rgb[int(h * WATERMARK[1]):, int(w * WATERMARK[0]):] = 0  # the watermark corner → background
    out = remove(Image.fromarray(rgb), session=_AI_SESSION)
    rgba = np.asarray(out.convert("RGBA"), dtype=np.uint8).copy()
    # HARDEN the matte: U²-Net's alpha is soft and frame-to-frame wobbly — left as-is it keeps a
    # hazy gray fringe (worst on frame 0, which then FLASHES at every loop wrap). Threshold to a
    # solid silhouette, shave one fringe pixel, drop stray specks, then re-feather crisply.
    solid = ndimage.binary_erosion(rgba[..., 3] > 110, iterations=1)
    lab, n = ndimage.label(solid)
    if n > 0:
        sizes = ndimage.sum(solid, lab, range(1, n + 1))
        keep = {i + 1 for i, s in enumerate(sizes) if s >= max(sizes) * 0.01}
        solid = np.isin(lab, list(keep))
    alpha = np.where(solid, 255, 0).astype(np.uint8)
    soft = ndimage.uniform_filter(alpha.astype(np.float32), size=3)
    rgba[..., 3] = np.minimum(alpha, soft.astype(np.uint8))
    return rgba


def key_frame(path: Path) -> np.ndarray:
    rgb = np.asarray(Image.open(path).convert("RGB"), dtype=np.uint8)
    h, w = rgb.shape[:2]
    rgb = rgb.copy()
    rgb[int(h * WATERMARK[1]):, int(w * WATERMARK[0]):] = 0  # the watermark corner → background
    luma = rgb.max(axis=2)
    # 1. CORE background: near-black regions connected to the frame border (interior darks survive)
    labels, _ = ndimage.label(luma < DARK)
    border = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    bg = np.isin(labels, border[border != 0])
    # 2. HYSTERESIS: the HEVC glow halo (luma ~25–50) hugs the background — let bg grow into it,
    #    but only GLOW_REACH px inward, so it can never tunnel deep into dark armor/hair.
    maybe = luma < GLOW
    for _ in range(GLOW_REACH):
        bg |= ndimage.binary_dilation(bg) & maybe
    opaque = ~bg
    # 3. drop stray specks (leftover noise islands), keep the figure + anything sizeable
    lab2, n2 = ndimage.label(opaque)
    if n2 > 0:
        sizes = ndimage.sum(opaque, lab2, range(1, n2 + 1))
        keep = {i + 1 for i, s in enumerate(sizes) if s >= max(sizes) * 0.01}
        opaque = np.isin(lab2, list(keep))
    alpha = np.where(opaque, 255, 0).astype(np.uint8)
    # feather: soften the matte edge one pixel so the cutout composites cleanly
    soft = ndimage.uniform_filter(alpha.astype(np.float32), size=3)
    alpha = np.minimum(alpha, soft.astype(np.uint8))
    return np.dstack([rgb, alpha])


def bleed_edges(rgba: np.ndarray) -> np.ndarray:
    """Fill (nearly) transparent pixels with their nearest opaque neighbour's colour. Without this,
    VP9's 4:2:0 chroma subsampling smears the transparent region's undefined RGB — which YUV
    treats as DARK GREEN (Y=U=V=0) — into the semi-transparent edge pixels (green fringes,
    worst on fast-motion frames)."""
    rgb, alpha = rgba[..., :3], rgba[..., 3]
    hollow = alpha < 8
    if hollow.any() and not hollow.all():
        _, (iy, ix) = ndimage.distance_transform_edt(hollow, return_indices=True)
        rgba = rgba.copy()
        rgba[..., :3] = rgb[iy, ix]
        rgba[..., 3] = alpha
    return rgba


def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    src = Path(sys.argv[1])
    name = sys.argv[2]
    height = int(sys.argv[sys.argv.index("--height") + 1]) if "--height" in sys.argv else 512
    ai = "--ai" in sys.argv # AI matting for clips the luma key can't separate (dark char on glow)
    # Vidu bakes a render PROGRESS BAR + noise into the first frames — drop two (--trim N to vary)
    trim = int(sys.argv[sys.argv.index("--trim") + 1]) if "--trim" in sys.argv else 2
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        frames = extract_frames(src, height, tmp)[trim:]
        print(f"{len(frames)} frames @ height {height} (dropped first {trim})")
        keyed = tmp / "keyed"
        keyed.mkdir()
        # key all frames, tracking the union bounding box of the figure across the WHOLE clip
        x0 = y0 = 10 ** 9
        x1 = y1 = -1
        arrs: list[np.ndarray] = []
        for f in frames:
            rgba = (key_frame_ai if ai else key_frame)(f)
            arrs.append(rgba)
            ys, xs = np.nonzero(rgba[..., 3])
            if len(xs):
                x0, x1 = min(x0, xs.min()), max(x1, xs.max())
                y0, y1 = min(y0, ys.min()), max(y1, ys.max())
        # AUTO-CROP to the figure (+margin): the generator's canvas is mostly empty air, and that
        # air is layout-width in the UI (it shoved the dialog bubble off-screen). Same box for
        # every frame keeps the loop rock-stable; even dimensions keep yuva420p happy.
        m = 6
        h, w = arrs[0].shape[:2]
        x0, y0, x1, y1 = max(0, x0 - m), max(0, y0 - m), min(w, x1 + m + 1), min(h, y1 + m + 1)
        if (x1 - x0) % 2: x1 -= 1
        if (y1 - y0) % 2: y1 -= 1
        print(f"figure crop: {x1 - x0}x{y1 - y0} (from {w}x{h})")
        for i, rgba in enumerate(arrs):
            Image.fromarray(rgba[y0:y1, x0:x1], "RGBA").save(keyed / f"k{i:04d}.png")
        # poster = first keyed frame
        poster = OUT_DIR / f"{name}.png"
        Image.open(keyed / "k0000.png").save(poster)
        webm = OUT_DIR / f"{name}.webm"
        subprocess.run(
            [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
             "-framerate", str(FPS), "-i", str(keyed / "k%04d.png"),
             "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "34",
             "-auto-alt-ref", "0", str(webm)],
            check=True,
        )
        print(f"wrote {webm}  ({webm.stat().st_size / 1024:.0f} KB)")
        print(f"wrote {poster}  ({poster.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
pack_unit_atlas.py — assemble + validate an 8-direction unit-sprite atlas for Wasteland Nations.

This is the deterministic *packing + validation* half of the unit-sprite pipeline
(docs/MECHANICS/unit-sprites.md). It does NOT draw or render characters — it takes per-direction,
per-stance frames (from a 3D render, or the built-in dummy generator) and lays them into the exact
atlas the engine loads, then emits a contact sheet so you can eyeball registration/alpha/facing.

Engine contract — MUST match client/src/engine/CharacterSheet.ts:
  • atlas  = 4096 x 1024 px, RGBA straight (non-premultiplied) alpha, no matte/chroma
  • cell   = 128 x 128 px  →  32 columns x 8 rows
  • rows   = facing, screen-octant order:  E SE S SW W NW N NE   (row 0 = facing screen-East)
  • cols   = stances concatenated:  idle 0-3, run 4-11, work 12-17   (more stances extend rightward)
  • feet/ground-contact point sits at (64, 92) in EVERY cell (matches sprite anchor 0.5 / 0.72);
    keep it identical across frames or the unit "swims".

Input layout:   <frames>/<stance>/<DIR>/<NN>.png      e.g.  frames/run/SE/03.png
  (<DIR> is one of E SE S SW W NW N NE; <NN> is the zero-padded frame index within the stance.)

Usage:
  py pack_unit_atlas.py dummy  <frames_dir>                 # write testable placeholder frames
  py pack_unit_atlas.py pack   <frames_dir> <out.png>       # build the atlas
        [--align feet|none]    feet = align each frame's alpha-bbox bottom-centre to (64,92)
                               none = frames are already 128x128 & registered; tile as-is
        [--contact]            also write <out>.contact.png (annotated validation sheet)
"""
from __future__ import annotations
import argparse, math, os, sys
from PIL import Image, ImageDraw, ImageFont

try:  # Windows consoles default to cp1252; make our output encoding-proof
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# ── engine contract (keep in sync with CharacterSheet.ts) ─────────────────────────────────────────
ENGINE_CELL = 128                                      # the size the engine loads; final atlas = 4096x1024
CELL = ENGINE_CELL                                     # active cell px (raise via --cell for a supersampled base)
DIRS = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"]   # row index = this order
ROWS = len(DIRS)                                       # 8
STANCES = {"idle": {"start": 0, "count": 4}, "run": {"start": 4, "count": 8},
           "work": {"start": 12, "count": 6}, "attack": {"start": 18, "count": 6},
           "death": {"start": 24, "count": 6}}
COLS = 32
FOOT = (CELL // 2, round(CELL * 0.72))                 # (64, 92) ground-contact point per cell (scales with CELL)


def set_cell(cell: int) -> None:
    """Switch the working cell size. The whole grid (atlas size + FOOT anchor) scales with it, so a
    supersampled base (e.g. --cell 512 → 16384x4096) keeps feet at the same *fractional* spot (0.5,
    0.72) and downsamples cleanly to the 128px engine atlas."""
    global CELL, FOOT
    CELL = cell
    FOOT = (CELL // 2, round(CELL * 0.72))

# screen-space unit vector per facing (for the dummy arrows / contact crosshair): +x right, +y down
DIR_VEC = {"E": (1, 0), "SE": (1, 1), "S": (0, 1), "SW": (-1, 1),
           "W": (-1, 0), "NW": (-1, -1), "N": (0, -1), "NE": (1, -1)}


def frame_path(frames: str, stance: str, d: str, idx: int) -> str:
    return os.path.join(frames, stance, d, f"{idx:02d}.png")


# ── packing ───────────────────────────────────────────────────────────────────────────────────────
def place(cell: Image.Image, frame: Image.Image, align: str, warns: list, where: str) -> None:
    """Composite one frame into a fresh 128x128 RGBA cell, registered per `align`."""
    if frame.mode != "RGBA":
        frame = frame.convert("RGBA")
    # matte check: a fully-opaque frame almost certainly has a baked background
    if frame.getextrema()[3] == (255, 255):
        warns.append(f"{where}: frame is fully opaque (no transparency) — looks like a baked matte")
    if align == "none":
        if frame.size != (CELL, CELL):
            warns.append(f"{where}: --align none expects {CELL}x{CELL}, got {frame.width}x{frame.height} (centring)")
        x = (CELL - frame.width) // 2
        y = (CELL - frame.height) // 2
        cell.paste(frame, (x, y), frame)
        return
    # align == "feet": map the opaque bbox bottom-centre onto FOOT
    bbox = frame.getbbox()
    if bbox is None:
        warns.append(f"{where}: frame is fully transparent (empty)")
        return
    l, t, r, b = bbox
    x = round(FOOT[0] - (l + r) / 2)
    y = round(FOOT[1] - b)
    if x < 0 or y < 0 or x + frame.width > CELL or y + frame.height > CELL:
        warns.append(f"{where}: content exceeds the {CELL}px cell after alignment — will be clipped")
    cell.paste(frame, (x, y), frame)


def build_atlas(frames: str, align: str):
    """Pack frames into an in-memory atlas. Returns (atlas, warnings, missing_count, cells) where
    `cells` maps (stance, dir, frame_index) -> the registered 128x128 cell (handy for a previewer)."""
    atlas = Image.new("RGBA", (COLS * CELL, ROWS * CELL), (0, 0, 0, 0))
    warns: list[str] = []
    missing = 0
    cells: dict = {}
    for stance, spec in STANCES.items():
        for fi in range(spec["count"]):
            col = spec["start"] + fi
            for ri, d in enumerate(DIRS):
                cell = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
                p = frame_path(frames, stance, d, fi)
                if os.path.isfile(p):
                    place(cell, Image.open(p), align, warns, f"{stance}/{d}/{fi:02d}")
                else:
                    missing += 1
                atlas.paste(cell, (col * CELL, ri * CELL))
                cells[(stance, d, fi)] = cell
    return atlas, warns, missing, cells


def pack(frames: str, out: str, align: str) -> Image.Image:
    atlas, warns, missing, _ = build_atlas(frames, align)
    atlas.save(out)
    print(f"✓ wrote {out}  ({atlas.width}x{atlas.height} RGBA, cell={CELL})")
    if missing:
        print(f"  · {missing} frame(s) missing → left transparent")
    for w in warns:
        print(f"  ! {w}")
    expect = (COLS * CELL, ROWS * CELL)
    if atlas.size != expect:
        print(f"  !! atlas is {atlas.size}, expected {expect} — STANCES/CELL out of sync")
    if CELL != ENGINE_CELL:
        print(f"  · supersampled base (cell={CELL}); paint over this, then `downscale` to the {ENGINE_CELL}px engine atlas")
    return atlas


# ── validation contact sheet ───────────────────────────────────────────────────────────────────────
def contact_sheet(atlas: Image.Image, out: str) -> None:
    """Atlas on a checker, with a cell grid, per-cell foot crosshair, and row/column labels."""
    pad_l, pad_t = 36, 18
    w, h = atlas.size
    sheet = Image.new("RGBA", (w + pad_l, h + pad_t), (24, 26, 22, 255))
    d = ImageDraw.Draw(sheet)
    # checkerboard behind the cells (scales with cell so a supersampled sheet doesn't draw millions of squares)
    sq = max(16, CELL // 8)
    for yy in range(0, h, sq):
        for xx in range(0, w, sq):
            if (xx // sq + yy // sq) % 2 == 0:
                d.rectangle([pad_l + xx, pad_t + yy, pad_l + xx + sq, pad_t + yy + sq], fill=(38, 40, 34, 255))
    sheet.alpha_composite(atlas, (pad_l, pad_t))
    try:
        font = ImageFont.truetype("consola.ttf", 11)
    except OSError:
        font = ImageFont.load_default()
    # grid + foot crosshairs
    for ri in range(ROWS):
        for ci in range(COLS):
            ox, oy = pad_l + ci * CELL, pad_t + ri * CELL
            d.rectangle([ox, oy, ox + CELL, oy + CELL], outline=(255, 255, 255, 40))
            fx, fy = ox + FOOT[0], oy + FOOT[1]
            d.line([fx - 5, fy, fx + 5, fy], fill=(255, 90, 80, 200))
            d.line([fx, fy - 5, fx, fy + 5], fill=(255, 90, 80, 200))
        d.text((4, pad_t + ri * CELL + CELL // 2 - 6), DIRS[ri], fill=(150, 240, 255, 255), font=font)
    # column header: stance + frame index
    for stance, spec in STANCES.items():
        for fi in range(spec["count"]):
            ci = spec["start"] + fi
            d.text((pad_l + ci * CELL + 3, 3), f"{stance[0]}{fi}", fill=(240, 210, 90, 255), font=font)
    sheet.save(out)
    print(f"✓ wrote {out}  (validation contact sheet)")


# ── dummy frame generator (so the packer is testable without a render) ──────────────────────────────
def draw_dummy(d_name: str, stance: str, fi: int) -> Image.Image:
    img = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
    dr = ImageDraw.Draw(img)
    bob = round(3 * math.sin(fi / max(1, STANCES[stance]["count"]) * 2 * math.pi)) if stance == "run" else 0
    foot_y = FOOT[1] - bob
    cx, bw, bh = FOOT[0], 14, 40
    dr.ellipse([cx - 9, foot_y - 2, cx + 9, foot_y + 3], fill=(0, 0, 0, 90))                 # contact shadow hint
    dr.rounded_rectangle([cx - bw // 2, foot_y - bh, cx + bw // 2, foot_y], radius=6, fill=(40, 42, 36, 255))  # body
    dr.ellipse([cx - 7, foot_y - bh - 12, cx + 7, foot_y - bh + 2], fill=(58, 52, 42, 255))  # head
    vx, vy = DIR_VEC[d_name]
    L = math.hypot(vx, vy)
    ux, uy = vx / L, vy / L
    ax, ay = cx, foot_y - bh // 2
    ex, ey = ax + ux * 24, ay + uy * 24
    dr.line([ax, ay, ex, ey], fill=(240, 200, 70, 255), width=3)                              # facing arrow
    px, py = -uy, ux
    dr.polygon([(ex, ey), (ex - ux * 8 + px * 5, ey - uy * 8 + py * 5),
                (ex - ux * 8 - px * 5, ey - uy * 8 - py * 5)], fill=(240, 200, 70, 255))       # arrowhead
    return img


def downscale(src: str, out: str, to: int) -> Image.Image:
    """Downsample a painted hi-res atlas to `to`px cells (4096x1024 at to=128 — the engine atlas).
    The sheet scales UNIFORMLY, so the 32x8 grid and the (0.5, 0.72) feet anchor are preserved exactly
    as long as the painter kept each figure on its cell. Lanczos for clean sprite downscaling."""
    img = Image.open(src).convert("RGBA")
    if img.width % COLS or img.height % ROWS:
        print(f"  ! src {img.size} isn't a clean {COLS}x{ROWS} grid — the downscale may misalign")
    target = (COLS * to, ROWS * to)
    out_img = img.resize(target, Image.LANCZOS)
    out_img.save(out)
    print(f"✓ wrote {out}  ({out_img.width}x{out_img.height} RGBA) ← {img.width}x{img.height}  [cell {img.width // COLS}→{to}]")
    return out_img


def make_dummy(frames: str) -> None:
    n = 0
    for stance, spec in STANCES.items():
        for fi in range(spec["count"]):
            for d_name in DIRS:
                p = frame_path(frames, stance, d_name, fi)
                os.makedirs(os.path.dirname(p), exist_ok=True)
                draw_dummy(d_name, stance, fi).save(p)
                n += 1
    print(f"✓ wrote {n} dummy frames under {frames}/  (idle 0-3, run 4-11, work 12-17 × 8 dirs)")


# ── CLI ─────────────────────────────────────────────────────────────────────────────────────────────
def main() -> int:
    ap = argparse.ArgumentParser(description="Pack/validate an 8-direction unit-sprite atlas (Wasteland Nations).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    pd = sub.add_parser("dummy", help="write testable placeholder frames")
    pd.add_argument("frames")
    pd.add_argument("--cell", type=int, default=ENGINE_CELL, help="cell px (default 128)")
    pp = sub.add_parser("pack", help="build the atlas from frames")
    pp.add_argument("frames")
    pp.add_argument("out")
    pp.add_argument("--align", choices=["feet", "none"], default="feet",
                    help="feet: align alpha-bbox bottom-centre to (cell/2, cell*0.72); none: tile cell-sized as-is")
    pp.add_argument("--cell", type=int, default=ENGINE_CELL,
                    help="cell px. 128 = engine atlas; raise (e.g. 512) for a supersampled paint-over base")
    pp.add_argument("--contact", action="store_true", help="also write <out>.contact.png")
    pp2 = sub.add_parser("downscale", help="downsample a painted hi-res atlas to the 4096x1024 engine atlas")
    pp2.add_argument("src", help="painted hi-res atlas (e.g. 16384x4096)")
    pp2.add_argument("out", help="engine atlas (4096x1024)")
    pp2.add_argument("--to", type=int, default=ENGINE_CELL, help="target cell px (engine = 128)")
    pp2.add_argument("--contact", action="store_true", help="also write <out>.contact.png at target res")
    a = ap.parse_args()
    if a.cmd == "dummy":
        set_cell(a.cell)
        make_dummy(a.frames)
    elif a.cmd == "pack":
        set_cell(a.cell)
        atlas = pack(a.frames, a.out, a.align)
        if a.contact:
            contact_sheet(atlas, os.path.splitext(a.out)[0] + ".contact.png")
    elif a.cmd == "downscale":
        out_img = downscale(a.src, a.out, a.to)
        if a.contact:
            set_cell(a.to)
            contact_sheet(out_img, os.path.splitext(a.out)[0] + ".contact.png")
    return 0


if __name__ == "__main__":
    sys.exit(main())

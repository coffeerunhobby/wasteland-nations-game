#!/usr/bin/env python3
"""
hex_cut.py — cut a REGION-MAP HEX TILE out of any image, with a live tiling preview.

Load an image, slide a pointy-top hexagon over it (drag), and watch the RIGHT panel tile that exact
selection into the region map's repeating hex lattice — so you can judge with your own eyes whether
the cut will read as a seamless terrain tile BEFORE committing. Click "Cut & export…" to save the
hexagon with everything outside it alpha-transparent, resampled to the engine's tile canvas
(334×384 — √3·192 × 2·192, the shape RegionMap draws; see requests/TODO.md "hex terrain tiles").

  py hex_cut.py                                  # GUI
  py hex_cut.py cut in.png out.png --cx 512 --cy 400 --size 300   # headless (smoke-testable)

Controls: drag = move the hexagon · mouse wheel = resize · arrow keys = 1px nudge (Shift = 10px).
Pure Pillow + Tkinter (stdlib), like the other tools/ utilities.
"""
from __future__ import annotations
import sys, os, math, argparse

OUT_W, OUT_H = 334, 384  # the engine hex-tile canvas (pointy-top, requests/TODO.md)
SS = 4  # mask supersample → antialiased hex edge


def hex_points(cx: float, cy: float, size: float) -> list[tuple[float, float]]:
    """Pointy-top hexagon (the region map's): W = √3·size, H = 2·size, centred on (cx, cy)."""
    w2, h4 = math.sqrt(3) * size / 2, size / 2
    return [(cx, cy - 2 * h4), (cx + w2, cy - h4), (cx + w2, cy + h4),
            (cx, cy + 2 * h4), (cx - w2, cy + h4), (cx - w2, cy - h4)]


def cut_hex(img, cx: float, cy: float, size: float, out_w: int = OUT_W, out_h: int = OUT_H, ss: int = SS):
    """Cut the hexagon at (cx, cy, size) from `img` → RGBA out_w×out_h tile, alpha outside the hex.
    `ss` = mask supersample (export uses 4 for a clean edge; the live preview uses 1 for speed)."""
    from PIL import Image, ImageDraw
    img = img.convert("RGBA")
    w, h = math.sqrt(3) * size, 2 * size
    box = (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
    filt = Image.LANCZOS if ss > 1 else Image.BILINEAR
    region = img.crop(tuple(round(v) for v in box)).resize((out_w * ss, out_h * ss), filt)
    mask = Image.new("L", (out_w * ss, out_h * ss), 0)
    ImageDraw.Draw(mask).polygon(hex_points(out_w * ss / 2, out_h * ss / 2, out_h * ss / 2), fill=255)
    region.putalpha(mask)
    return region.resize((out_w, out_h), filt) if ss > 1 else region


def cli_cut(a) -> None:
    from PIL import Image
    out = cut_hex(Image.open(a.inp), a.cx, a.cy, a.size, a.out_w, a.out_h)
    out.save(a.out)
    print(f"wrote {a.out}  {out.size}  (hex at cx={a.cx} cy={a.cy} size={a.size})")


def gui() -> None:
    import tkinter as tk
    from tkinter import filedialog
    from PIL import Image, ImageTk, ImageDraw

    MAIN_W, MAIN_H = 640, 560
    PREV_W, PREV_H = 430, 560

    import time
    state = {"img": None, "path": None, "scale": 1.0, "cx": 0.0, "cy": 0.0, "size": 200.0,
             "tk_main": None, "tk_prev": None, "drag": None, "prev_after": None, "prev_t": 0.0}

    root = tk.Tk()
    root.title("Hex cutter — cut a region-map terrain tile, judge the tiling live")

    controls = tk.Frame(root); controls.pack(side="left", fill="y", padx=8, pady=8)
    main = tk.Canvas(root, width=MAIN_W, height=MAIN_H, bg="#26281f", highlightthickness=0)
    main.pack(side="left", padx=(8, 4), pady=8)
    prev = tk.Canvas(root, width=PREV_W, height=PREV_H, bg="#26281f", highlightthickness=0)
    prev.pack(side="left", padx=(4, 8), pady=8)

    def to_screen(x: float, y: float) -> tuple[float, float]:
        return x * state["scale"], y * state["scale"]

    def to_src(x: float, y: float) -> tuple[float, float]:
        return x / state["scale"], y / state["scale"]

    def render_main() -> None:
        img = state["img"]
        if img is None:
            return
        main.delete("all")
        main.create_image(0, 0, image=state["tk_main"], anchor="nw")
        pts = hex_points(*to_screen(state["cx"], state["cy"]), state["size"] * state["scale"])
        main.create_polygon([c for p in pts for c in p], outline="#ffd246", fill="", width=2)

    def render_preview(fast: bool = False) -> None:
        """Tile the CURRENT selection into the region-map lattice (3-wide pointy-top rows) so any
        repeat seam / edge mismatch is visible before cutting. `fast` = the live-drag path (ss=1)."""
        img = state["img"]
        if img is None:
            return
        state["prev_t"] = time.time()
        tile = cut_hex(img, state["cx"], state["cy"], state["size"], OUT_W // 2, OUT_H // 2, ss=1 if fast else 2)
        tw, th = tile.size
        row_h = round(th * 0.75)
        comp = Image.new("RGBA", (PREV_W, PREV_H), (38, 40, 31, 255))
        for j in range(-1, PREV_H // row_h + 2):
            for i in range(-1, PREV_W // tw + 2):
                x = i * tw + (j % 2) * (tw // 2)
                y = j * row_h
                comp.alpha_composite(tile, (x - tw // 2, y - th // 2))
        state["tk_prev"] = ImageTk.PhotoImage(comp)
        prev.delete("all")
        prev.create_image(0, 0, image=state["tk_prev"], anchor="nw")
        prev.create_text(PREV_W // 2, 12, text="tiling preview — will the cut repeat cleanly?",
                         fill="#b9b2a0", font=("Segoe UI", 9))

    def schedule_preview() -> None:
        """LIVE throttle (not a debounce): re-renders every ~120ms WHILE dragging — you watch the
        tiling change as the hex moves — with a trailing call so the final position always lands."""
        if time.time() - state["prev_t"] >= 0.12:
            render_preview(fast=True)
            return
        if state["prev_after"]:
            root.after_cancel(state["prev_after"])
        state["prev_after"] = root.after(120, lambda: render_preview(fast=True))

    def clamp() -> None:
        img = state["img"]
        if img is None:
            return
        w, h = math.sqrt(3) * state["size"], 2 * state["size"]
        state["cx"] = max(w / 2, min(img.width - w / 2, state["cx"]))
        state["cy"] = max(h / 2, min(img.height - h / 2, state["cy"]))

    def do_open() -> None:
        p = filedialog.askopenfilename(filetypes=[("Images", "*.png;*.jpg;*.jpeg;*.webp"), ("All", "*.*")])
        if not p:
            return
        img = Image.open(p).convert("RGBA")
        state["img"], state["path"] = img, p
        state["scale"] = min(MAIN_W / img.width, MAIN_H / img.height, 1.0)
        disp = img.resize((max(1, round(img.width * state["scale"])), max(1, round(img.height * state["scale"]))), Image.LANCZOS)
        state["tk_main"] = ImageTk.PhotoImage(disp)
        state["cx"], state["cy"] = img.width / 2, img.height / 2
        state["size"] = min(img.width / math.sqrt(3), img.height / 2) * 0.4
        clamp(); render_main(); render_preview()
        root.title(f"hex cutter — {os.path.basename(p)} ({img.width}×{img.height})")

    def do_cut() -> None:
        if state["img"] is None:
            return
        p = filedialog.asksaveasfilename(defaultextension=".png", initialfile="hex-terrain-tile.png",
                                         filetypes=[("PNG", "*.png")])
        if not p:
            return
        cut_hex(state["img"], state["cx"], state["cy"], state["size"]).save(p)
        root.title(f"hex cutter — saved {os.path.basename(p)} ({OUT_W}×{OUT_H})")

    # drag = move the hexagon; wheel = resize; arrows = fine nudge
    def on_down(e):  # noqa: ANN001
        state["drag"] = (e.x, e.y, state["cx"], state["cy"])

    def on_move(e):  # noqa: ANN001
        d = state["drag"]
        if not d or state["img"] is None:
            return
        dx, dy = to_src(e.x - d[0], e.y - d[1])
        state["cx"], state["cy"] = d[2] + dx, d[3] + dy
        clamp(); render_main(); schedule_preview()

    def on_up(_e):  # noqa: ANN001
        state["drag"] = None
        render_preview()

    def on_wheel(e):  # noqa: ANN001
        if state["img"] is None:
            return
        state["size"] = max(24.0, state["size"] * (1.05 if e.delta > 0 else 1 / 1.05))
        clamp(); render_main(); schedule_preview()

    def on_key(e):  # noqa: ANN001
        if state["img"] is None:
            return
        step = 10 if e.state & 0x0001 else 1  # Shift = 10px
        dx = {"Left": -step, "Right": step}.get(e.keysym, 0)
        dy = {"Up": -step, "Down": step}.get(e.keysym, 0)
        if dx or dy:
            state["cx"] += dx; state["cy"] += dy
            clamp(); render_main(); schedule_preview()

    main.bind("<ButtonPress-1>", on_down)
    main.bind("<B1-Motion>", on_move)
    main.bind("<ButtonRelease-1>", on_up)
    main.bind("<MouseWheel>", on_wheel)
    root.bind("<Key>", on_key)

    tk.Button(controls, text="Open image…", command=do_open).pack(fill="x", pady=2)
    tk.Button(controls, text="Cut & export…", command=do_cut).pack(fill="x", pady=2)
    tk.Label(controls, text="drag — move the hex\nwheel — resize\narrows — nudge (Shift ×10)\n\n"
                            f"export: {OUT_W}×{OUT_H} RGBA,\nalpha outside the hex",
             justify="left", fg="#888").pack(fill="x", pady=(10, 0))
    root.mainloop()


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "cut":
        ap = argparse.ArgumentParser(prog="hex_cut cut")
        ap.add_argument("inp"); ap.add_argument("out")
        ap.add_argument("--cx", type=float, required=True)
        ap.add_argument("--cy", type=float, required=True)
        ap.add_argument("--size", type=float, required=True, help="hex size (centre→vertex) in source px")
        ap.add_argument("--out-w", type=int, default=OUT_W)
        ap.add_argument("--out-h", type=int, default=OUT_H)
        cli_cut(ap.parse_args(sys.argv[2:]))
    else:
        gui()


if __name__ == "__main__":
    main()

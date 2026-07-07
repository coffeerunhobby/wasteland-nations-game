#!/usr/bin/env python3
"""
camera_fit.py — re-project a sprite as if the camera's pan / tilt / yaw changed, to sit a building or
rubble image squarely on the engine's iso ground footprint.

The image is treated as a flat quad in 3D; we rotate it (yaw about the vertical axis, tilt/pitch about
the horizontal axis, roll in-plane), project it back to 2D, then warp the pixels to match. An iso
footprint diamond is overlaid so you can line the base up to the N×N tile the engine pins to.

Two modes:

  # interactive GUI — load an image, drag the sliders, watch it warp over the footprint, export:
  py camera_fit.py                       (or:  py camera_fit.py gui)

  # headless / scriptable — apply a fixed transform (also how we smoke-test the math):
  py camera_fit.py warp in.png out.png --tilt -6 --yaw 0 --scale 1.04 --pany 4 [--size 256x192]

Angles are degrees, 0 = unchanged. `--persp` is the camera distance in px (large = near-orthographic,
small = strong perspective). `--size WxH` sets the output canvas (default: same as input).
Pure Pillow + Tkinter (stdlib); no numpy.
"""
from __future__ import annotations
import sys, os, math, argparse


# ── perspective math (no numpy) ───────────────────────────────────────────────────────────────────
def _solve(A, b):
    """Solve the 8×8 linear system A·x = b by Gaussian elimination with partial pivoting."""
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[piv][col]) < 1e-12:
            continue
        M[col], M[piv] = M[piv], M[col]
        pv = M[col][col]
        M[col] = [v / pv for v in M[col]]
        for r in range(n):
            if r != col and M[r][col] != 0:
                f = M[r][col]
                M[r] = [a - f * b_ for a, b_ in zip(M[r], M[col])]
    return [M[i][n] for i in range(n)]


def find_coeffs(target, source):
    """8 PIL PERSPECTIVE coeffs that place `source` image corners at `target` output corners."""
    A, b = [], []
    for (tx, ty), (sx, sy) in zip(target, source):
        A.append([tx, ty, 1, 0, 0, 0, -sx * tx, -sx * ty]); b.append(sx)
        A.append([0, 0, 0, tx, ty, 1, -sy * tx, -sy * ty]); b.append(sy)
    return _solve(A, b)


def projected_quad(W, H, yaw, tilt, roll, persp, scale, panx, pany, outW, outH):
    """Rotate the image quad in 3D (yaw→tilt→roll), project, scale+pan → 4 output corners."""
    cy, sy = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    ct, st = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    cr, sr = math.cos(math.radians(roll)), math.sin(math.radians(roll))
    corners3d = [(-W / 2, -H / 2, 0), (W / 2, -H / 2, 0), (W / 2, H / 2, 0), (-W / 2, H / 2, 0)]
    out = []
    for x, y, z in corners3d:
        x1, y1, z1 = x * cy + z * sy, y, -x * sy + z * cy          # yaw   (about Y, vertical)
        x2, y2, z2 = x1, y1 * ct - z1 * st, y1 * st + z1 * ct       # tilt  (about X, horizontal)
        x3, y3 = x2 * cr - y2 * sr, x2 * sr + y2 * cr               # roll  (about Z, in-plane)
        denom = max(1e-3, persp - z2)
        px = x3 * persp / denom
        py = y3 * persp / denom
        out.append((outW / 2 + px * scale + panx, outH / 2 + py * scale + pany))
    return out


def warp_image(img, yaw=0, tilt=0, roll=0, persp=3000.0, scale=1.0, panx=0.0, pany=0.0, size=None):
    """Return `img` re-projected by the camera params, on a transparent `size` canvas (default: input)."""
    from PIL import Image
    img = img.convert("RGBA")
    W, H = img.size
    outW, outH = size or (W, H)
    src = [(0, 0), (W, 0), (W, H), (0, H)]
    dst = projected_quad(W, H, yaw, tilt, roll, persp, scale, panx, pany, outW, outH)
    coeffs = find_coeffs(dst, src)
    return img.transform((outW, outH), Image.PERSPECTIVE, coeffs, Image.BICUBIC)


def footprint_diamond(outW, outH, n):
    """The engine's N×N footprint diamond in the bottom band: pivot (W/2, H−N*32), ±N*64 / ±N*32."""
    cx, cy = outW / 2, outH - n * 32
    return [(cx, cy - n * 32), (cx + n * 64, cy), (cx, cy + n * 32), (cx - n * 64, cy)]


# ── headless CLI ──────────────────────────────────────────────────────────────────────────────────
def cli_warp(a):
    from PIL import Image
    size = None
    if a.size:
        w, h = a.size.lower().split("x"); size = (int(w), int(h))
    out = warp_image(Image.open(a.inp), a.yaw, a.tilt, a.roll, a.persp, a.scale, a.panx, a.pany, size)
    out.save(a.out)
    print(f"wrote {a.out}  {out.size}  (yaw={a.yaw} tilt={a.tilt} roll={a.roll} scale={a.scale} "
          f"pan=({a.panx},{a.pany}) persp={a.persp})")


# ── interactive GUI ─────────────────────────────────────────────────────────────────────────────--
def gui():
    import tkinter as tk
    from tkinter import filedialog
    from PIL import Image, ImageTk, ImageDraw

    state = {"img": None, "path": None, "tkimg": None, "bgtk": None}
    root = tk.Tk()
    root.title("Sprite camera-fit — pan / tilt / yaw onto the iso footprint")

    controls = tk.Frame(root); controls.pack(side="left", fill="y", padx=8, pady=8)
    canvas = tk.Canvas(root, width=560, height=560, bg="#2a2c26", highlightthickness=0)
    canvas.pack(side="right", padx=8, pady=8)

    # the CANVAS floor is bg.png too (cover-cropped to 560²) — shown from startup, so no green void
    # before an image is opened; render() re-draws it beneath every preview.
    def draw_canvas_bg():
        if state["bgtk"] is None:
            p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bg.png")
            if not os.path.isfile(p):
                return
            src = Image.open(p).convert("RGBA")
            sc = max(560 / src.width, 560 / src.height)
            scaled = src.resize((max(1, round(src.width * sc)), max(1, round(src.height * sc))), Image.LANCZOS)
            ox, oy = (scaled.width - 560) // 2, (scaled.height - 560) // 2
            state["bgtk"] = ImageTk.PhotoImage(scaled.crop((ox, oy, ox + 560, oy + 560)))
        canvas.create_image(280, 280, image=state["bgtk"])

    sliders = {}
    def add_slider(name, lo, hi, init, res=1.0, fine=None):
        """A labelled slider with −/+ fine-step buttons at its end. `fine` defaults to `res` — the
        Scale widget re-quantizes its variable to `resolution`, so a fine step SMALLER than the
        resolution just snaps back; keep them equal (want 0.01 nudges? set res=0.01 too)."""
        fine = res if fine is None else fine
        tk.Label(controls, text=name, anchor="w").pack(fill="x")
        v = tk.DoubleVar(value=init)
        row = tk.Frame(controls); row.pack(fill="x")
        s = tk.Scale(row, from_=lo, to=hi, resolution=res, orient="horizontal",
                     variable=v, length=180, command=lambda _=None: render())
        s.pack(side="left", fill="x", expand=True)
        def nudge(sign):
            v.set(round(max(lo, min(hi, v.get() + sign * fine)), 4))
            render()
        tk.Button(row, text="−", width=2, command=lambda: nudge(-1)).pack(side="left", padx=(4, 1), pady=(16, 0))
        tk.Button(row, text="+", width=2, command=lambda: nudge(+1)).pack(side="left", padx=(0, 0), pady=(16, 0))
        sliders[name] = v
        return v

    # fine 0.01 only where it matters (angles + scale); pans nudge by the pixel, perspective by 50.
    add_slider("Tilt (pitch °)", -45, 45, 0, 0.01)
    add_slider("Yaw °", -45, 45, 0, 0.01)
    add_slider("Roll °", -30, 30, 0, 0.01)
    add_slider("Scale", 0.3, 2.5, 1.0, 0.01)
    add_slider("Pan X", -200, 200, 0, 1)
    add_slider("Pan Y", -200, 200, 0, 1)
    add_slider("Perspective (dist)", 200, 6000, 3000, 50)
    add_slider("Footprint N", 1, 6, 2, 1)

    def cur_size():
        return state["img"].size if state["img"] else (256, 256)

    # backdrop: bg.png beside this script (in-game ground — judge the sprite against the real look),
    # COVER-scaled to the canvas and cached per size. Falls back to a checker if bg.png is missing.
    bg_cache = {"size": None, "img": None}
    def backdrop(outW, outH):
        if bg_cache["size"] == (outW, outH):
            return bg_cache["img"].copy()
        bg = None
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bg.png")
        if os.path.isfile(p):
            src = Image.open(p).convert("RGBA")
            sc = max(outW / src.width, outH / src.height)  # cover: fill + centre-crop
            scaled = src.resize((max(1, round(src.width * sc)), max(1, round(src.height * sc))), Image.LANCZOS)
            ox, oy = (scaled.width - outW) // 2, (scaled.height - outH) // 2
            bg = scaled.crop((ox, oy, ox + outW, oy + outH))
        else:
            bg = Image.new("RGBA", (outW, outH), (0, 0, 0, 0))
            d0 = ImageDraw.Draw(bg); sq = 16
            for yy in range(0, outH, sq):
                for xx in range(0, outW, sq):
                    if (xx // sq + yy // sq) % 2 == 0:
                        d0.rectangle([xx, yy, xx + sq, yy + sq], fill=(58, 60, 54, 255))
        bg_cache["size"], bg_cache["img"] = (outW, outH), bg
        return bg.copy()

    def render():
        if state["img"] is None:
            return
        outW, outH = cur_size()
        warped = warp_image(
            state["img"], sliders["Yaw °"].get(), sliders["Tilt (pitch °)"].get(),
            sliders["Roll °"].get(), sliders["Perspective (dist)"].get(), sliders["Scale"].get(),
            sliders["Pan X"].get(), sliders["Pan Y"].get(), (outW, outH))
        # bg.png backdrop + footprint diamond, scaled to fit the 560² canvas
        comp = backdrop(outW, outH)
        comp.alpha_composite(warped)
        # footprint diamond at 40% opacity — drawn on its own layer then composited, so it BLENDS
        # over the art (drawing a low-alpha colour directly would overwrite pixels, not blend)
        overlay = Image.new("RGBA", (outW, outH), (0, 0, 0, 0))
        ImageDraw.Draw(overlay).polygon(footprint_diamond(outW, outH, int(sliders["Footprint N"].get())),
                                        outline=(255, 210, 70, 102), width=3)
        comp.alpha_composite(overlay)
        sc = min(540 / outW, 540 / outH)
        disp = comp.resize((max(1, int(outW * sc)), max(1, int(outH * sc))), Image.NEAREST)
        state["tkimg"] = ImageTk.PhotoImage(disp)
        canvas.delete("all")
        draw_canvas_bg()
        canvas.create_image(280, 280, image=state["tkimg"])

    def do_open():
        p = filedialog.askopenfilename(filetypes=[("PNG", "*.png"), ("All", "*.*")])
        if not p:
            return
        state["img"] = Image.open(p).convert("RGBA"); state["path"] = p
        root.title(f"camera-fit — {os.path.basename(p)} ({state['img'].size[0]}×{state['img'].size[1]})")
        render()

    def do_export():
        if state["img"] is None:
            return
        p = filedialog.asksaveasfilename(defaultextension=".png",
                                         initialfile=(os.path.splitext(os.path.basename(state["path"]))[0] + "-fit.png"))
        if not p:
            return
        outW, outH = cur_size()
        warp_image(state["img"], sliders["Yaw °"].get(), sliders["Tilt (pitch °)"].get(),
                   sliders["Roll °"].get(), sliders["Perspective (dist)"].get(), sliders["Scale"].get(),
                   sliders["Pan X"].get(), sliders["Pan Y"].get(), (outW, outH)).save(p)
        root.title(f"camera-fit — saved {os.path.basename(p)}")

    def do_reset():
        defaults = {"Tilt (pitch °)": 0, "Yaw °": 0, "Roll °": 0, "Scale": 1.0,
                    "Pan X": 0, "Pan Y": 0, "Perspective (dist)": 3000, "Footprint N": 2}
        for k, v in defaults.items():
            sliders[k].set(v)
        render()

    tk.Frame(controls, height=8).pack()
    tk.Button(controls, text="Open image…", command=do_open).pack(fill="x", pady=2)
    tk.Button(controls, text="Export fitted PNG…", command=do_export).pack(fill="x", pady=2)
    tk.Button(controls, text="Reset", command=do_reset).pack(fill="x", pady=2)
    tk.Label(controls, text="Footprint = the engine's\nN×N tile (yellow). Line the\nbuilding base up to it.",
             justify="left", fg="#888").pack(fill="x", pady=(10, 0))
    draw_canvas_bg() # ground visible from startup, before any image is opened
    root.mainloop()


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "warp":
        ap = argparse.ArgumentParser(prog="camera_fit warp")
        ap.add_argument("inp"); ap.add_argument("out")
        ap.add_argument("--yaw", type=float, default=0); ap.add_argument("--tilt", type=float, default=0)
        ap.add_argument("--roll", type=float, default=0); ap.add_argument("--scale", type=float, default=1.0)
        ap.add_argument("--panx", type=float, default=0); ap.add_argument("--pany", type=float, default=0)
        ap.add_argument("--persp", type=float, default=3000.0); ap.add_argument("--size", default=None)
        cli_warp(ap.parse_args(sys.argv[2:]))
    else:
        gui()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
unit_studio.py — a little desktop UI for the 8-direction unit-sprite packer.

Load frames (e.g. frames from your image generator), see them packed into the engine atlas, scrub /
play the animation per direction, and zoom in to check registration — then export the 4096x1024 sheet.

It reuses pack_unit_atlas.build_atlas, so the preview is EXACTLY what the engine would render.

Run:   py unit_studio.py            (or:  py unit_studio.py --frames ./frames)

Frame layout on disk:  <frames>/<stance>/<DIR>/<NN>.png   e.g.  frames/run/SE/03.png
You can also build the set inside the app: pick a slot (stance + compass direction + frame slider),
then "Set frame from image…" to drop a generated image into that slot (auto feet-aligned).
"""
from __future__ import annotations
import argparse, os, shutil, sys
import tkinter as tk
from tkinter import ttk, filedialog, messagebox

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack_unit_atlas import build_atlas, frame_path, STANCES, DIRS, CELL, FOOT  # noqa: E402
from PIL import Image, ImageDraw, ImageTk  # noqa: E402

# compass cell (row, col) for each facing in a 3x3 grid (centre stays empty)
COMPASS = {"NW": (0, 0), "N": (0, 1), "NE": (0, 2), "W": (1, 0), "E": (1, 2), "SW": (2, 0), "S": (2, 1), "SE": (2, 2)}


def checker(w: int, h: int, sq: int = 8) -> Image.Image:
    img = Image.new("RGBA", (w, h), (40, 42, 38, 255))
    d = ImageDraw.Draw(img)
    for y in range(0, h, sq):
        for x in range(0, w, sq):
            if (x // sq + y // sq) % 2 == 0:
                d.rectangle([x, y, x + sq, y + sq], fill=(54, 56, 50, 255))
    return img


class Studio:
    def __init__(self, root: tk.Tk):
        self.root = root
        root.title("Unit Sprite Studio — 8-dir packer")
        root.configure(bg="#1b1d1a")
        self.frames_dir: str | None = None
        self.cells: dict = {}
        self.align = tk.StringVar(value="feet")
        self.stance = tk.StringVar(value="run")
        self.facing = tk.StringVar(value="S")
        self.frame_i = tk.IntVar(value=0)
        self.zoom = tk.IntVar(value=4)
        self.fps = tk.IntVar(value=10)
        self.show_cross = tk.BooleanVar(value=True)
        self.show_grid = tk.BooleanVar(value=True)
        self.playing = False
        self._after = None
        self._photo = None
        self._build_ui()
        self.refresh()

    # ── layout ──────────────────────────────────────────────────────────────────────────────────
    def _build_ui(self) -> None:
        bar = tk.Frame(self.root, bg="#23261f")
        bar.pack(fill="x")
        tk.Button(bar, text="Open frames…", command=self.open_frames).pack(side="left", padx=4, pady=5)
        tk.Button(bar, text="New folder…", command=self.new_frames).pack(side="left", padx=2)
        self.path_lbl = tk.Label(bar, text="(no frames loaded)", bg="#23261f", fg="#c9cabc")
        self.path_lbl.pack(side="left", padx=8)
        tk.Label(bar, text="align:", bg="#23261f", fg="#9a9c8e").pack(side="left")
        ttk.OptionMenu(bar, self.align, "feet", "feet", "none", command=lambda *_: self.rebuild()).pack(side="left")
        tk.Button(bar, text="Export atlas…", command=self.export).pack(side="right", padx=6)

        body = tk.Frame(self.root, bg="#1b1d1a")
        body.pack(fill="both", expand=True)
        self.canvas = tk.Canvas(body, bg="#101210", highlightthickness=0, width=560, height=560)
        self.canvas.pack(side="left", fill="both", expand=True, padx=8, pady=8)

        side = tk.Frame(body, bg="#1b1d1a")
        side.pack(side="right", fill="y", padx=6, pady=8)
        # compass
        tk.Label(side, text="Direction", bg="#1b1d1a", fg="#f0d68a").pack()
        comp = tk.Frame(side, bg="#1b1d1a")
        comp.pack(pady=4)
        self.dir_btns = {}
        for d, (r, c) in COMPASS.items():
            b = tk.Button(comp, text=d, width=4, command=lambda d=d: self.set_dir(d))
            b.grid(row=r, column=c, padx=1, pady=1)
            self.dir_btns[d] = b
        # stance
        tk.Label(side, text="Stance", bg="#1b1d1a", fg="#f0d68a").pack(pady=(10, 0))
        for s in STANCES:
            tk.Radiobutton(side, text=s, value=s, variable=self.stance, command=self.on_stance,
                           bg="#1b1d1a", fg="#c9cabc", selectcolor="#3a3d35").pack(anchor="w")
        # per-slot editing
        tk.Button(side, text="Set frame from image…", command=self.set_frame).pack(fill="x", pady=(12, 2))
        tk.Button(side, text="Clear this frame", command=self.clear_frame).pack(fill="x")
        tk.Checkbutton(side, text="foot crosshair", variable=self.show_cross, command=self.refresh,
                       bg="#1b1d1a", fg="#c9cabc", selectcolor="#3a3d35").pack(anchor="w", pady=(12, 0))
        tk.Checkbutton(side, text="cell grid", variable=self.show_grid, command=self.refresh,
                       bg="#1b1d1a", fg="#c9cabc", selectcolor="#3a3d35").pack(anchor="w")

        foot = tk.Frame(self.root, bg="#23261f")
        foot.pack(fill="x")
        self.play_btn = tk.Button(foot, text="▶ Play", width=8, command=self.toggle_play)
        self.play_btn.pack(side="left", padx=6, pady=6)
        self.frame_lbl = tk.Label(foot, text="", bg="#23261f", fg="#c9cabc", width=12)
        self.frame_lbl.pack(side="left")
        self.frame_scale = tk.Scale(foot, from_=0, to=0, orient="horizontal", variable=self.frame_i,
                                    command=lambda *_: self.refresh(), bg="#23261f", fg="#c9cabc",
                                    troughcolor="#14110c", highlightthickness=0, length=180, label="frame")
        self.frame_scale.pack(side="left", padx=6)
        tk.Scale(foot, from_=1, to=24, orient="horizontal", variable=self.fps, bg="#23261f", fg="#c9cabc",
                 troughcolor="#14110c", highlightthickness=0, length=110, label="fps").pack(side="left", padx=6)
        tk.Scale(foot, from_=1, to=10, orient="horizontal", variable=self.zoom, command=lambda *_: self.refresh(),
                 bg="#23261f", fg="#c9cabc", troughcolor="#14110c", highlightthickness=0, length=110,
                 label="zoom ×").pack(side="left", padx=6)
        self.status = tk.Label(foot, text="", bg="#23261f", fg="#9a9c8e", anchor="e")
        self.status.pack(side="right", padx=8)

    # ── data ────────────────────────────────────────────────────────────────────────────────────
    def open_frames(self) -> None:
        d = filedialog.askdirectory(title="Open frames folder")
        if d:
            self.frames_dir = d
            self.rebuild()

    def new_frames(self) -> None:
        d = filedialog.askdirectory(title="Choose an (empty) folder for frames")
        if d:
            self.frames_dir = d
            self.rebuild()

    def rebuild(self) -> None:
        if not self.frames_dir:
            self.cells = {}
        else:
            _atlas, warns, missing, self.cells = build_atlas(self.frames_dir, self.align.get())
            self.status.config(text=f"{missing} empty · {len(warns)} warning(s)")
        self.path_lbl.config(text=self.frames_dir or "(no frames loaded)")
        self.refresh()

    def set_dir(self, d: str) -> None:
        self.facing.set(d)
        self.refresh()

    def on_stance(self) -> None:
        self.frame_i.set(0)
        self.refresh()

    def set_frame(self) -> None:
        if not self.frames_dir:
            messagebox.showinfo("No folder", "Open or create a frames folder first.")
            return
        src = filedialog.askopenfilename(title="Pick an image for this slot",
                                         filetypes=[("Images", "*.png *.webp *.jpg *.jpeg")])
        if not src:
            return
        dst = frame_path(self.frames_dir, self.stance.get(), self.facing.get(), self.frame_i.get())
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        Image.open(src).convert("RGBA").save(dst)  # normalise to RGBA PNG
        self.rebuild()

    def clear_frame(self) -> None:
        if not self.frames_dir:
            return
        p = frame_path(self.frames_dir, self.stance.get(), self.facing.get(), self.frame_i.get())
        if os.path.isfile(p):
            os.remove(p)
        self.rebuild()

    # ── rendering ───────────────────────────────────────────────────────────────────────────────
    def count(self) -> int:
        return STANCES[self.stance.get()]["count"]

    def refresh(self) -> None:
        cnt = self.count()
        self.frame_scale.config(to=cnt - 1)
        if self.frame_i.get() > cnt - 1:
            self.frame_i.set(cnt - 1)
        for d, b in self.dir_btns.items():
            b.config(relief="sunken" if d == self.facing.get() else "raised",
                     bg="#5e5128" if d == self.facing.get() else "#2a2c24",
                     fg="#f0d68a" if d == self.facing.get() else "#c9cabc")
        self.frame_lbl.config(text=f"{self.stance.get()} {self.frame_i.get() + 1}/{cnt}")
        cell = self.cells.get((self.stance.get(), self.facing.get(), self.frame_i.get()))
        if cell is None:
            cell = Image.new("RGBA", (CELL, CELL), (0, 0, 0, 0))
        z = self.zoom.get()
        view = cell.resize((CELL * z, CELL * z), Image.NEAREST)
        bg = checker(CELL * z, CELL * z, max(6, 2 * z))
        bg.alpha_composite(view)
        dr = ImageDraw.Draw(bg)
        if self.show_grid.get():
            dr.rectangle([0, 0, CELL * z - 1, CELL * z - 1], outline=(255, 255, 255, 70))
        if self.show_cross.get():
            fx, fy = FOOT[0] * z, FOOT[1] * z
            dr.line([fx - 7, fy, fx + 7, fy], fill=(255, 90, 80, 230))
            dr.line([fx, fy - 7, fx, fy + 7], fill=(255, 90, 80, 230))
        self._photo = ImageTk.PhotoImage(bg)
        self.canvas.delete("all")
        cw, ch = max(self.canvas.winfo_width(), 1), max(self.canvas.winfo_height(), 1)
        self.canvas.create_image(cw // 2, ch // 2, image=self._photo)

    # ── playback ────────────────────────────────────────────────────────────────────────────────
    def toggle_play(self) -> None:
        self.playing = not self.playing
        self.play_btn.config(text="⏸ Pause" if self.playing else "▶ Play")
        if self.playing:
            self._tick()
        elif self._after:
            self.root.after_cancel(self._after)
            self._after = None

    def _tick(self) -> None:
        if not self.playing:
            return
        self.frame_i.set((self.frame_i.get() + 1) % self.count())
        self.refresh()
        self._after = self.root.after(int(1000 / max(1, self.fps.get())), self._tick)

    # ── export ──────────────────────────────────────────────────────────────────────────────────
    def export(self) -> None:
        if not self.frames_dir:
            messagebox.showinfo("Nothing to export", "Load some frames first.")
            return
        out = filedialog.asksaveasfilename(title="Export atlas", defaultextension=".png",
                                           initialfile="survivor-iso-8dir.png", filetypes=[("PNG", "*.png")])
        if not out:
            return
        atlas, _w, _m, _c = build_atlas(self.frames_dir, self.align.get())
        atlas.save(out)
        messagebox.showinfo("Exported", f"Wrote {atlas.width}×{atlas.height} atlas:\n{out}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Unit Sprite Studio — load/preview/pack 8-dir unit frames.")
    ap.add_argument("--frames", help="preload a frames folder on startup")
    ap.add_argument("--selftest", action="store_true", help="construct + render once headlessly, then exit")
    a = ap.parse_args()
    root = tk.Tk()
    app = Studio(root)
    if a.frames:
        app.frames_dir = a.frames
        app.rebuild()
    if a.selftest:
        root.update_idletasks()
        root.update()
        app.toggle_play()
        root.update()
        app.toggle_play()
        print("selftest OK:",
              f"frames_dir={app.frames_dir!r}", f"cells={len(app.cells)}", f"count={app.count()}")
        root.destroy()
        return 0
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())

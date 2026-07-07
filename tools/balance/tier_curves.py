#!/usr/bin/env python3
"""Unit tier-scaling analysis — fit growth curves between the Tier-1 and Tier-8 stat anchors.

    Usage:  py tools/balance/tier_curves.py

Reads nothing; the anchor numbers are inlined from the verified stat sheets (shared/src/game/
units.ts header + the reference data). Emits:
  - a console table of per-tier growth factors + interpolated tiers 1..8 per line
  - docs/DESIGN/unit-tier-scaling.svg   (the committed chart)
  - a PNG twin of the chart (scratchpad or --png PATH) for quick eyeballing

Model: identity stats (speed / range / rate-of-fire) are FROZEN per line; power stats grow
geometrically, stat(t) = stat1 * g^(t-1) with g = (stat8/stat1)^(1/7) so the curve hits both
verified endpoints exactly. Armor emerges as a line-flavoured share of health.
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# ── verified anchors ─────────────────────────────────────────────────────────────────────────
# (damage, health, cost) scale; (speed, range, rof) identity. T1 from tutorial-era sheets,
# T8 from the Tier-8 barracks sheets. Line matching rationale in unit-tier-scaling.md.
LINES = {
    "scout line (Scout → Ghost)": {
        "hue": "#3b82c4",
        "t1": {"name": "Scout", "damage": 6, "health": 28, "cost": 10, "speed": 2650, "range": 1, "rof": 2.0},
        "t8": {"name": "Ghost", "damage": 62, "health": 290, "cost": 80, "speed": 3200, "range": 96, "rof": 2.0, "armor": 21},
    },
    "brawler line (Clubber → Destroyer)": {
        "hue": "#c44b3b",
        "t1": {"name": "Clubber", "damage": 9, "health": 42, "cost": 10, "speed": 1860, "range": 1, "rof": 0.5},
        "t8": {"name": "Destroyer", "damage": 61, "health": 540, "cost": 80, "speed": 1860, "range": 1, "rof": 0.5, "armor": 56},
    },
    "ranged line (Spearman → Sharpshooter)": {
        "hue": "#3f9c4e",
        "t1": {"name": "Spearman", "damage": 22, "health": 55, "cost": None, "speed": 1504, "range": 192, "rof": 1.5},
        "t8": {"name": "Sharpshooter", "damage": 120, "health": 340, "cost": 80, "speed": 1504, "range": 192, "rof": 0.66, "armor": 13},
    },
}
# mid-line cross-checks (verified units whose tier slot is unknown — plotted at their hp-implied tier)
CROSS = [
    {"name": "Knife Fighter", "line": "scout line (Scout → Ghost)", "damage": 21, "health": 140},
    {"name": "Longbowman", "line": "ranged line (Spearman → Sharpshooter)", "damage": 38, "health": 85},
]
TIERS = 8


def g_of(a: float, b: float) -> float:
    return (b / a) ** (1 / (TIERS - 1))


def series(t1: float, t8: float) -> list[float]:
    g = g_of(t1, t8)
    return [t1 * g ** (t - 1) for t in range(1, TIERS + 1)]


def analyze() -> dict:
    out = {}
    for label, ln in LINES.items():
        a, b = ln["t1"], ln["t8"]
        row = {
            "hue": ln["hue"],
            "g_damage": g_of(a["damage"], b["damage"]),
            "g_health": g_of(a["health"], b["health"]),
            "g_cost": g_of(a["cost"], b["cost"]) if a["cost"] else None,
            "damage": series(a["damage"], b["damage"]),
            "health": series(a["health"], b["health"]),
            "armor_share": b["armor"] / b["health"],
            "frozen": {
                "speed": (a["speed"], b["speed"]),
                "range": (a["range"], b["range"]),
                "rof": (a["rof"], b["rof"]),
            },
        }
        out[label] = row
    return out


def implied_tier(t1: float, t8: float, v: float) -> float:
    g = g_of(t1, t8)
    return 1 + math.log(v / t1) / math.log(g)


# ── chart ────────────────────────────────────────────────────────────────────────────────────
W, H = 960, 560
PLOT = (70, 64, 610, 470)  # x0,y0,x1,y1 of the log plot
YMIN, YMAX = 4, 700


def sx(t: float) -> float:
    x0, _, x1, _ = PLOT
    return x0 + (t - 1) / (TIERS - 1) * (x1 - x0)


def sy(v: float) -> float:
    _, y0, _, y1 = PLOT
    f = (math.log(v) - math.log(YMIN)) / (math.log(YMAX) - math.log(YMIN))
    return y1 - f * (y1 - y0)


def build_marks(data: dict) -> dict:
    """All drawable geometry, backend-independent (shared by the SVG writer and PNG twin)."""
    polys, dots, labels = [], [], []
    for label, row in data.items():
        for stat, dash in (("health", None), ("damage", "6 5")):
            pts = [(sx(t + 1), sy(v)) for t, v in enumerate(row[stat])]
            polys.append({"pts": pts, "hue": row["hue"], "dash": dash})
            for i in (0, TIERS - 1):  # verified endpoints get solid dots
                dots.append({"x": pts[i][0], "y": pts[i][1], "hue": row["hue"], "big": True})
        ln = LINES[label]
        labels.append({"x": sx(8) + 8, "y": sy(row["health"][-1]), "text": f'{ln["t8"]["name"]} hp {ln["t8"]["health"]}', "hue": row["hue"]})
        labels.append({"x": sx(8) + 8, "y": sy(row["damage"][-1]), "text": f'dmg {ln["t8"]["damage"]}', "hue": row["hue"]})
        labels.append({"x": sx(1) - 4, "y": sy(row["health"][0]) - 8, "text": f'{ln["t1"]["name"]}', "hue": row["hue"], "anchor": "end"})
    for c in CROSS:  # cross-check stars at hp-implied tier
        row = LINES[c["line"]]
        ti = implied_tier(row["t1"]["health"], row["t8"]["health"], c["health"])
        dots.append({"x": sx(ti), "y": sy(c["health"]), "hue": "#8a5fbf", "star": True})
        labels.append({"x": sx(ti) + 7, "y": sy(c["health"]) - 7, "text": f'{c["name"]} (fits T{ti:.1f})', "hue": "#8a5fbf"})
    return {"polys": polys, "dots": dots, "labels": labels}


def write_svg(data: dict, path: Path) -> None:
    m = build_marks(data)
    x0, y0, x1, y1 = PLOT
    s = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="Segoe UI, Arial, sans-serif">',
        f'<rect width="{W}" height="{H}" fill="#ffffff"/>',
        f'<text x="{W/2}" y="30" text-anchor="middle" font-size="17" font-weight="700" fill="#222">Unit tier scaling — verified T1 &amp; T8 anchors, geometric fit (log scale)</text>',
        f'<text x="{W/2}" y="48" text-anchor="middle" font-size="11" fill="#666">solid = health · dashed = damage · dots = verified sheets · stars = mid-line cross-checks at their hp-implied tier</text>',
    ]
    for v in (5, 10, 20, 50, 100, 200, 500):
        y = sy(v)
        s.append(f'<line x1="{x0}" y1="{y:.1f}" x2="{x1}" y2="{y:.1f}" stroke="#e3e3e3"/>')
        s.append(f'<text x="{x0 - 8}" y="{y + 4:.1f}" text-anchor="end" font-size="11" fill="#555">{v}</text>')
    for t in range(1, TIERS + 1):
        x = sx(t)
        s.append(f'<line x1="{x:.1f}" y1="{y0}" x2="{x:.1f}" y2="{y1}" stroke="#f0f0f0"/>')
        s.append(f'<text x="{x:.1f}" y="{y1 + 18}" text-anchor="middle" font-size="12" fill="#333">T{t}</text>')
    s.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" fill="none" stroke="#999"/>')
    for p in m["polys"]:
        pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in p["pts"])
        dash = f' stroke-dasharray="{p["dash"]}"' if p["dash"] else ""
        s.append(f'<polyline points="{pts}" fill="none" stroke="{p["hue"]}" stroke-width="2.2"{dash}/>')
    for d in m["dots"]:
        if d.get("star"):
            s.append(f'<path d="M {d["x"]:.1f} {d["y"] - 6:.1f} l 1.8 4 4.2 .4 -3.2 2.9 1 4.2 -3.8 -2.3 -3.8 2.3 1 -4.2 -3.2 -2.9 4.2 -.4 z" fill="{d["hue"]}"/>')
        else:
            s.append(f'<circle cx="{d["x"]:.1f}" cy="{d["y"]:.1f}" r="4.4" fill="{d["hue"]}" stroke="#fff" stroke-width="1.2"/>')
    for lb in m["labels"]:
        anchor = lb.get("anchor", "start")
        s.append(f'<text x="{lb["x"]:.1f}" y="{lb["y"] + 4:.1f}" text-anchor="{anchor}" font-size="11" font-weight="600" fill="{lb["hue"]}">{lb["text"]}</text>')
    # right panel: growth factors
    rx = 780
    s.append(f'<text x="{rx}" y="{y0 + 8}" font-size="13" font-weight="700" fill="#222">Per-tier growth ×g</text>')
    yy = y0 + 30
    for label, row in data.items():
        short = label.split(" (")[0]
        s.append(f'<text x="{rx}" y="{yy}" font-size="11.5" font-weight="600" fill="{row["hue"]}">{short}</text>')
        cost = f' · cost ×{row["g_cost"]:.2f}' if row["g_cost"] else ""
        s.append(f'<text x="{rx}" y="{yy + 15}" font-size="11.5" fill="#444">hp ×{row["g_health"]:.2f} · dmg ×{row["g_damage"]:.2f}{cost}</text>')
        s.append(f'<text x="{rx}" y="{yy + 30}" font-size="11.5" fill="#444">armor@T8 = {row["armor_share"]*100:.0f}% of hp</text>')
        yy += 52
    s.append(f'<text x="{rx}" y="{yy + 4}" font-size="12" font-weight="700" fill="#222">Rounded model ✨</text>')
    for i, line in enumerate((
        "health ×1.40 / tier",
        "damage ×1.33 / tier",
        "cost ×1.35 / tier (10 → 80)",
        "speed · range · RoF frozen",
        "armor ≈ share × health (≥T4)",
    )):
        s.append(f'<text x="{rx}" y="{yy + 22 + i * 15}" font-size="11.5" fill="#333">{line}</text>')
    s.append("</svg>")
    path.write_text("\n".join(s), encoding="utf-8")
    print(f"wrote {path}")


def write_png(data: dict, path: Path) -> None:
    from PIL import Image, ImageDraw

    m = build_marks(data)
    img = Image.new("RGB", (W, H), "#ffffff")
    dr = ImageDraw.Draw(img)
    x0, y0, x1, y1 = PLOT
    dr.text((W / 2 - 190, 18), "Unit tier scaling - T1 & T8 anchors, geometric fit (log)", fill="#222")
    for v in (5, 10, 20, 50, 100, 200, 500):
        y = sy(v)
        dr.line([(x0, y), (x1, y)], fill="#e3e3e3")
        dr.text((x0 - 30, y - 6), str(v), fill="#555")
    for t in range(1, TIERS + 1):
        dr.text((sx(t) - 6, y1 + 8), f"T{t}", fill="#333")
    dr.rectangle([x0, y0, x1, y1], outline="#999")
    for p in m["polys"]:
        pts = p["pts"]
        if p["dash"]:
            for i in range(len(pts) - 1):  # crude dash: split each segment
                ax, ay = pts[i]; bx, by = pts[i + 1]
                for k in range(0, 10, 2):
                    dr.line([(ax + (bx - ax) * k / 10, ay + (by - ay) * k / 10), (ax + (bx - ax) * (k + 1) / 10, ay + (by - ay) * (k + 1) / 10)], fill=p["hue"], width=2)
        else:
            dr.line(pts, fill=p["hue"], width=3)
    for d in m["dots"]:
        r = 5 if d.get("big") else 4
        dr.ellipse([d["x"] - r, d["y"] - r, d["x"] + r, d["y"] + r], fill=d["hue"], outline="#fff")
    for lb in m["labels"]:
        off = -60 if lb.get("anchor") == "end" else 0
        dr.text((lb["x"] + off, lb["y"] - 4), lb["text"], fill=lb["hue"])
    rx, yy = 780, y0 + 20
    for label, row in data.items():
        dr.text((rx, yy), label.split(" (")[0], fill=row["hue"])
        cost = f' cost x{row["g_cost"]:.2f}' if row["g_cost"] else ""
        dr.text((rx, yy + 14), f'hp x{row["g_health"]:.2f} dmg x{row["g_damage"]:.2f}{cost}', fill="#444")
        yy += 46
    img.save(path)
    print(f"wrote {path}")


def main() -> None:
    data = analyze()
    for label, row in data.items():
        ln = LINES[label]
        print(f"\n== {label} ==")
        f = row["frozen"]
        print(f"  frozen: speed {f['speed'][0]}->{f['speed'][1]}  range {f['range'][0]}->{f['range'][1]}  rof {f['rof'][0]}->{f['rof'][1]}")
        cost = f"  cost x{row['g_cost']:.3f}/tier" if row["g_cost"] else ""
        print(f"  growth: hp x{row['g_health']:.3f}/tier  dmg x{row['g_damage']:.3f}/tier{cost}  armor@T8 {row['armor_share']*100:.1f}% of hp")
        print("  tier:   " + "  ".join(f"T{t+1}" for t in range(TIERS)))
        print("  health: " + "  ".join(f"{v:.0f}" for v in row["health"]))
        print("  damage: " + "  ".join(f"{v:.0f}" for v in row["damage"]))
    for c in CROSS:
        row = LINES[c["line"]]
        thp = implied_tier(row["t1"]["health"], row["t8"]["health"], c["health"])
        tdm = implied_tier(row["t1"]["damage"], row["t8"]["damage"], c["damage"])
        print(f"\ncross-check {c['name']}: hp implies T{thp:.1f}, dmg implies T{tdm:.1f}")
    svg = ROOT / "docs" / "DESIGN" / "unit-tier-scaling.svg"
    write_svg(data, svg)
    png = Path(sys.argv[sys.argv.index("--png") + 1]) if "--png" in sys.argv else svg.with_suffix(".preview.png")
    write_png(data, png)


if __name__ == "__main__":
    main()

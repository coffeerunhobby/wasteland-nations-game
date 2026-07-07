#!/usr/bin/env python3
"""
make_scout_blockout.py — build a LOW-POLY BLOCKOUT of the Scout (unit-scout-t1) in Blender, as a
stand-in source model until a properly-modelled .blend exists. Primitive geometry + flat colour zones
chosen for 128px readability per requests/source-resources/unit-scout-t1-art-brief.md:
tan hood/scarf/mantle, faded-teal chest, brown trousers, charcoal boots, backpack, low knife, lean.

Run through Blender:
  blender --background --python make_scout_blockout.py -- --out C:/path/unit-scout-t1.blend

Output: a .blend with the figure standing on z=0, facing +Y — feed it to render_unit_blender.py.
NOTE: this is programmer-art to validate the pipeline/silhouette; not the final art.
"""
import bpy, sys, argparse

TAN = (0.64, 0.54, 0.38); TEAL = (0.27, 0.46, 0.45); BROWN = (0.40, 0.32, 0.22)
CHAR = (0.12, 0.11, 0.10); OLIVE = (0.46, 0.44, 0.35); DARK = (0.17, 0.14, 0.11)
PACK = (0.29, 0.23, 0.16); STEEL = (0.56, 0.56, 0.60); SKIN = (0.22, 0.18, 0.14)


_mats = {}


def mat(c):
    key = tuple(round(v, 3) for v in c)
    if key not in _mats:
        m = bpy.data.materials.new("zone")
        m.diffuse_color = (c[0], c[1], c[2], 1.0)  # workbench MATERIAL mode reads this
        m.roughness = 1.0
        m.metallic = 0.0
        _mats[key] = m
    return _mats[key]


def col(o, c):
    o.data.materials.clear()
    o.data.materials.append(mat(c))
    return o


def cube(loc, dims, c, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = dims
    return col(o, c)


def cyl(loc, r, depth, c, rot=(0, 0, 0), v=12):
    bpy.ops.mesh.primitive_cylinder_add(vertices=v, radius=r, depth=depth, location=loc, rotation=rot)
    return col(bpy.context.active_object, c)


def sph(loc, r, c):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=8, radius=r, location=loc)
    return col(bpy.context.active_object, c)


def cone(loc, r1, r2, depth, c, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(vertices=14, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    return col(bpy.context.active_object, c)


def build():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    # legs (slightly apart) — feet on z=0
    for sx in (-1, 1):
        x = 0.10 * sx
        cube((x, 0.02, 0.055), (0.15, 0.24, 0.11), CHAR)          # boot
        cyl((x, 0, 0.30), 0.065, 0.40, BROWN)                      # shin
        cyl((x, 0, 0.66), 0.085, 0.36, BROWN)                      # thigh
    cube((0, 0, 0.92), (0.28, 0.19, 0.20), BROWN)                  # hips / waist
    cube((0, 0.04, 1.20), (0.30, 0.20, 0.38), TEAL)               # chest — pushed FORWARD so teal reads
    cube((0, 0.05, 1.02), (0.30, 0.12, 0.08), CHAR)               # utility belt
    cube((0.16, 0.10, 0.96), (0.10, 0.08, 0.13), PACK)            # side pouch
    # short shoulder mantle (over the BACK + shoulders only — does NOT cover the teal front)
    cube((0, -0.10, 1.30), (0.42, 0.16, 0.30), TAN, rot=(0.20, 0, 0))
    cube((0, -0.12, 1.04), (0.34, 0.12, 0.22), TAN, rot=(0.30, 0, 0))   # ragged back hem
    # arms (down at sides)
    for sx in (-1, 1):
        x = 0.23 * sx
        sph((x, -0.02, 1.34), 0.085, TAN)                         # shoulder cap (cloth)
        cyl((x + 0.01 * sx, 0, 1.14), 0.055, 0.34, OLIVE)        # upper arm
        cyl((x + 0.02 * sx, 0.02, 0.88), 0.05, 0.30, OLIVE)      # wrapped forearm
        sph((x + 0.03 * sx, 0.03, 0.72), 0.05, SKIN)             # hand
    # curved knife held low in the right hand (+x), blade down
    cube((0.30, 0.06, 0.55), (0.03, 0.05, 0.30), STEEL, rot=(0.15, 0, 0))
    # head + hood + scarf
    sph((0, 0.01, 1.55), 0.115, SKIN)                            # face (sits in hood shadow)
    cone((0, -0.015, 1.63), 0.175, 0.03, 0.30, TAN)              # pointed hood
    cyl((0, 0.0, 1.62), 0.16, 0.16, TAN, rot=(1.571, 0, 0))      # hood back/sides
    cyl((0, 0.05, 1.40), 0.12, 0.10, TAN, rot=(1.571, 0, 0))     # scarf around neck
    # backpack + bedroll on the back (−Y)
    cube((0, -0.20, 1.18), (0.26, 0.16, 0.34), PACK)
    cyl((0, -0.205, 1.40), 0.07, 0.30, TAN, rot=(0, 1.571, 0))   # bedroll across the top
    cube((0, -0.205, 1.02), (0.20, 0.10, 0.10), BROWN)          # lower pouch
    # join into one mesh so it travels as a unit (still origin at world 0)
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
    bpy.ops.object.join()
    bpy.context.active_object.name = "scout_blockout"


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    build()
    bpy.ops.wm.save_as_mainfile(filepath=a.out)
    print(f"[scout_blockout] saved {a.out}")


if __name__ == "__main__":
    main()

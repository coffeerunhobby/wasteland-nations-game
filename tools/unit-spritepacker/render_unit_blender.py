#!/usr/bin/env python3
"""
render_unit_blender.py — render a rigged character to 8 isometric directions, in the layout that
tools/unit-spritepacker/pack_unit_atlas.py consumes. This is the RENDER step of the unit-sprite
pipeline (docs/MECHANICS/unit-sprites.md); the packer/studio do the pack + validate.

Run it through Blender (NOT plain python):

  # render the rigged model in model.blend (feet at world origin, facing +Y):
  blender model.blend --background --python render_unit_blender.py -- \
      --out ./frames --idle 1:4 --run 5:12 --elevation 30 --yaw0 0

  # self-test with a built-in stand-in figure (no model needed) — proves the chain:
  blender --background --python render_unit_blender.py -- --test --out ./frames --idle 1:4 --run 1:8

Output:  <out>/<stance>/<DIR>/<NN>.png   (DIR in E SE S SW W NW N NE; row 0 = E)

Camera: an ORTHOGRAPHIC camera orbits the character at `--elevation` (default 30° = the 2:1 dimetric
angle) in 45° azimuth steps for the 8 facings. The model stays put; orbiting the camera is what gives
the 8 directions. `--yaw0` sets the azimuth that reads as East (row 0) — tune it so the rendered
facing matches the engine, then `FACING_OFFSET` can be 0. Feet land near the bottom of the frame;
pack with `--align feet` (the packer snaps them to (64,92)).
"""
import bpy, math, os, sys, argparse
from mathutils import Vector

DIRS = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"]


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(prog="render_unit_blender")
    ap.add_argument("--out", required=True, help="frames output dir (packer layout)")
    ap.add_argument("--size", type=int, default=128, help="cell pixel size (128)")
    ap.add_argument("--elevation", type=float, default=30.0, help="camera elevation deg (30 = 2:1 dimetric)")
    ap.add_argument("--scale", type=float, default=2.4, help="orthographic scale = BU shown vertically")
    ap.add_argument("--target-z", type=float, default=0.95, help="look-at height in BU (frames the figure)")
    ap.add_argument("--dist", type=float, default=10.0, help="camera distance (ortho: framing-neutral)")
    ap.add_argument("--yaw0", type=float, default=0.0, help="azimuth deg that reads as East (row 0)")
    ap.add_argument("--ccw", action="store_true", help="orbit counter-clockwise (flip if mirrored)")
    ap.add_argument("--engine", default="BLENDER_WORKBENCH", help="render engine (workbench=fast/flat)")
    ap.add_argument("--texture", action="store_true", help="workbench: shade from base-colour TEXTURE (finished art) instead of flat MATERIAL colour")
    ap.add_argument("--clay", action="store_true", help="flat GREY clay render (mid-grey body, light sword) to inspect geometry/grip against busy textures")
    ap.add_argument("--idle", default="1:4", help="idle frames: a:b (every frame) or a:b:n (sample n evenly)")
    ap.add_argument("--run", default="1:8", help="run frames: a:b (every frame) or a:b:n (sample n evenly)")
    ap.add_argument("--work", default=None, help="work frames: a:b or a:b:n (optional 'work' stance)")
    ap.add_argument("--attack", default=None, help="attack frames: a:b or a:b:n (optional 'attack' stance)")
    ap.add_argument("--death", default=None, help="death frames: a:b or a:b:n (optional 'death' stance)")
    ap.add_argument("--test", action="store_true", help="build a stand-in figure (no model needed)")
    return ap.parse_args(argv)


def frames_for(spec):
    """`a:b` -> every frame in [a,b]; `a:b:n` -> n frames sampled evenly across [a,b]
    (so a long authored loop can yield exactly the 4 idle / 8 run the engine wants)."""
    parts = [int(x) for x in spec.split(":")]
    if len(parts) == 3:
        a, b, n = parts
        return [a] if n <= 1 else [round(a + (b - a) * i / (n - 1)) for i in range(n)]
    if len(parts) == 2:
        a, b = parts
        return list(range(a, b + 1))
    return [parts[0]]


def build_test_figure():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    bpy.ops.mesh.primitive_cylinder_add(radius=0.26, depth=1.35, location=(0, 0, 0.675))   # body, feet at z=0
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.23, location=(0, 0, 1.6))                 # head
    bpy.ops.mesh.primitive_cone_add(radius1=0.13, depth=0.42, location=(0, 0.34, 1.25),
                                    rotation=(math.radians(90), 0, 0))                       # nose on +Y = facing


def setup(a):
    scene = bpy.context.scene
    scene.render.engine = a.engine
    scene.render.resolution_x = scene.render.resolution_y = a.size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    try:  # default AgX view-transform desaturates/lifts; Standard renders the material colours true
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    if hasattr(scene.display, "shading"):  # workbench: lit + soft shadow + cavity → form, not flat paint
        sh = scene.display.shading
        sh.light = "STUDIO"
        sh.color_type = "OBJECT" if a.clay else ("TEXTURE" if a.texture else "MATERIAL")
        sh.show_shadows = True
        sh.shadow_intensity = 0.5
        sh.show_cavity = True
        sh.cavity_type = "BOTH"
        sh.curvature_ridge_factor = 1.0
        sh.curvature_valley_factor = 1.0
        sh.show_object_outline = False
    cam_data = bpy.data.cameras.new("iso_cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = a.scale
    cam = bpy.data.objects.new("iso_cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def find_hips():
    """The pelvis/hips bone, so the camera can track it and a drifting (non-in-place) run stays centred."""
    for o in bpy.data.objects:
        if o.type == "ARMATURE":
            for b in o.pose.bones:
                nm = b.name.lower()
                if "hips" in nm or "pelvis" in nm:
                    return o, b.name
    return None, None


def place_cam(cam, a, dir_idx, target):
    t = Vector(target)
    el = math.radians(a.elevation)
    az = math.radians(a.yaw0 + (-1 if a.ccw else 1) * dir_idx * 45.0)
    pos = Vector((t.x + a.dist * math.cos(el) * math.sin(az),
                  t.y - a.dist * math.cos(el) * math.cos(az),
                  t.z + a.dist * math.sin(el)))
    cam.location = pos
    cam.rotation_euler = (t - pos).to_track_quat("-Z", "Y").to_euler()


def main():
    a = parse_args()
    if a.test:
        build_test_figure()
    scene, cam = setup(a)
    if a.clay:  # OBJECT-colour clay: mid-grey body, light-steel sword → the grip reads against the shape
        for o in bpy.data.objects:
            if o.type == "MESH":
                o.color = (0.9, 0.92, 0.96, 1.0) if "sword" in o.name.lower() else (0.5, 0.5, 0.52, 1.0)
    hips_obj, hips_bone = find_hips()
    stances = {"idle": frames_for(a.idle), "run": frames_for(a.run)}
    if a.work:
        stances["work"] = frames_for(a.work)
    if a.attack:
        stances["attack"] = frames_for(a.attack)
    if a.death:
        stances["death"] = frames_for(a.death)
    n = 0
    for stance, frames in stances.items():
        for di, d in enumerate(DIRS):
            for ci, f in enumerate(frames):
                scene.frame_set(f)
                if hips_obj:                                  # re-centre on the (possibly drifting) hips
                    hp = hips_obj.matrix_world @ hips_obj.pose.bones[hips_bone].matrix.translation
                    tgt = (hp.x, hp.y, a.target_z)
                else:
                    tgt = (0.0, 0.0, a.target_z)
                place_cam(cam, a, di, tgt)
                p = os.path.join(a.out, stance, d, f"{ci:02d}.png")
                os.makedirs(os.path.dirname(p), exist_ok=True)
                scene.render.filepath = p
                bpy.ops.render.render(write_still=True)
                n += 1
    print(f"[render_unit] wrote {n} frames to {a.out}  ({len(DIRS)} dirs x idle/run)")


if __name__ == "__main__":
    main()

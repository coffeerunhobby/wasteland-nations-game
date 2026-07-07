#!/usr/bin/env python3
"""
build_scout_mixamo.py — assemble the Scout source model from two Mixamo FBX exports (a character +
idle, and the same character + an in-place run) into one rigged, recoloured .blend ready for
render_unit_blender.py.

  blender --background --python build_scout_mixamo.py -- \
      --idle  requests/source-resources/mixamo/idle-female.fbx \
      --run   requests/source-resources/mixamo/running.fbx \
      --out   requests/source-resources/unit-scout-t1.blend

Steps: import idle (base rig+mesh) → import run, copy its Action onto the base rig as an NLA strip
after the idle, drop the duplicate → recolour the body into scout palette zones by bone region (no
extra geometry, so it animates perfectly) → save. Prints the IDLE_RANGE / RUN_RANGE frame ranges to
feed the renderer. (Clothing kitbash — hood/mantle/pack — is a later pass; v1 nails colour + motion.)
"""
import bpy, sys, argparse
from mathutils import Vector

# Per-unit palettes — the colours we want ON SCREEN (sRGB 0..1). DARK overall → grimy silhouette at
# 128px. diffuse_color is LINEAR so we convert (sRGB**2.2). The "teal" key is the torso/chest zone.
PALETTES = {
    "scout": {  # lean scout — muted dusty teal chest accent (the bright cyan read horrible)
        "tan": (0.42, 0.35, 0.24), "teal": (0.30, 0.37, 0.36), "brown": (0.26, 0.20, 0.14),
        "char": (0.09, 0.08, 0.07), "olive": (0.31, 0.30, 0.21), "skin": (0.46, 0.35, 0.27),
        "cap": (0.20, 0.17, 0.13), "steel": (0.30, 0.30, 0.32),
    },
    "worker": {  # lean laborer — earthy olive work jacket, NO blue/cyan (per the worker brief)
        "tan": (0.44, 0.37, 0.26), "teal": (0.36, 0.38, 0.27), "brown": (0.30, 0.23, 0.15),
        "char": (0.10, 0.09, 0.08), "olive": (0.36, 0.37, 0.26), "skin": (0.46, 0.35, 0.27),
        "cap": (0.24, 0.21, 0.15), "steel": (0.32, 0.32, 0.33),
    },
}
ZONE_SRGB = PALETTES["scout"]
ZONE_COL = {k: tuple(v ** 2.2 for v in c) for k, c in ZONE_SRGB.items()}


def zone_of(bone_base: str) -> str:
    b = bone_base.lower()
    if "foot" in b or "toe" in b:
        return "char"            # boots
    if "leg" in b:
        return "brown"           # trousers
    if "hand" in b:
        return "skin"
    if "forearm" in b or b.endswith("arm") or "shoulder" in b and False:
        return "olive"
    if "arm" in b:
        return "olive"           # sleeves
    if "spine" in b or "shoulder" in b:
        return "teal"            # chest / vest accent
    if "hips" in b:
        return "brown"
    if "head" in b or "neck" in b:
        return "skin"            # face/neck visible under the cap
    return "olive"


def mats():
    out = {}
    for name, c in ZONE_COL.items():
        m = bpy.data.materials.new(f"scout_{name}")
        m.diffuse_color = (c[0], c[1], c[2], 1.0)
        m.roughness = 1.0
        m.metallic = 0.0
        out[name] = m
    return out


def recolour(obj, zone_mats, joints_all=None):
    zones = list(ZONE_COL.keys())
    obj.data.materials.clear()
    for z in zones:
        obj.data.materials.append(zone_mats[z])
    idx = {z: i for i, z in enumerate(zones)}
    vgroups = obj.vertex_groups
    me = obj.data
    if joints_all:                                  # the ball-joint mesh → uniform dark
        for p in me.polygons:
            p.material_index = idx[joints_all]
        me.update(); return
    for p in me.polygons:
        w = {}
        for vi in p.vertices:
            for g in me.vertices[vi].groups:
                w[g.group] = w.get(g.group, 0.0) + g.weight
        if w:
            gi = max(w, key=w.get)
            base = vgroups[gi].name.split(":")[-1]
            p.material_index = idx[zone_of(base)]
        else:
            p.material_index = idx["olive"]
    me.update()


def import_fbx(path):
    before = set(bpy.data.objects)
    before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    new_act = [a for a in bpy.data.actions if a not in before_act]
    arm = next((o for o in new if o.type == "ARMATURE"), None)
    meshes = [o for o in new if o.type == "MESH"]
    return arm, meshes, (new_act[0] if new_act else None), new


def dress(arm, zone_mats, preset):
    """Kitbash clothing onto the rig, per preset. SCOUT = hood + face wrap + torn shoulder cloak +
    bedroll-topped backpack + curved knife (a hooded silhouette that reads in all 8 dirs). WORKER =
    cap + goggles + neck scarf + pack + hammer. Pieces are built at the rest pose then bone-parented
    (keep_transform) so they ride the head/spine/hand bones and animate with the character."""
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()

    def wpos(bone, t):
        pb = arm.pose.bones.get(bone)
        return None if pb is None else arm.matrix_world @ pb.head.lerp(pb.tail, t)

    foot, toe = wpos("mixamorig:LeftFoot", 0.0), wpos("mixamorig:LeftToeBase", 0.0)
    if foot and toe:
        fwd = (toe - foot); fwd.z = 0.0
        fwd = fwd.normalized() if fwd.length > 1e-4 else Vector((0, -1, 0))
    else:
        fwd = Vector((0, -1, 0))
    back = -fwd
    pieces = []

    def add(o, bone, zone):
        o.data.materials.clear(); o.data.materials.append(zone_mats[zone]); pieces.append((o, bone))

    def cube(loc, dims):
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.active_object; o.scale = dims; return o

    def sph(loc, r):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=r, location=loc); return bpy.context.active_object

    def cone(loc, r1, r2, depth):
        bpy.ops.mesh.primitive_cone_add(vertices=18, radius1=r1, radius2=r2, depth=depth, location=loc); return bpy.context.active_object

    if preset == "scout":
        # HOODED SCOUT (per unit-scout-t1-concept-turnaround): hood + face wrap + torn shoulder cloak +
        # bedroll-topped backpack + a curved knife in hand. The silhouette must read in all 8 dirs.
        # (head HOOD-dome + FACE-WRAP spheres removed — the two balls stacked on the head read as a
        #  "weird snowman" at 128px; the scout goes bare-headed until a proper hood mesh is authored)
        nk = wpos("mixamorig:Neck", 0.4)
        if nk:
            scarf = sph((nk.x, nk.y, nk.z), 0.085); scarf.scale = (1.3, 1.25, 0.85)
            add(scarf, "mixamorig:Neck", "tan")                        # wrapped SCARF mass at the neck
        sh = wpos("mixamorig:Spine2", 0.6)
        if sh:
            yoke = sph((sh.x, sh.y, sh.z + 0.02), 0.15); yoke.scale = (1.5, 1.25, 0.55)
            add(yoke, "mixamorig:Spine2", "tan")                       # torn shoulder MANTLE (yoke over the shoulders)
            add(cube((sh.x + back.x * 0.10, sh.y + back.y * 0.10, sh.z - 0.10), (0.34, 0.05, 0.30)),
                "mixamorig:Spine2", "tan")                            # CLOAK back panel draping down
        sp = wpos("mixamorig:Spine1", 0.5)
        if sp:
            add(cube((sp.x + back.x * 0.15, sp.y + back.y * 0.15, sp.z + 0.04), (0.24, 0.16, 0.30)),
                "mixamorig:Spine1", "brown")                          # BACKPACK
            add(cube((sp.x + back.x * 0.16, sp.y + back.y * 0.16, sp.z + 0.22), (0.26, 0.10, 0.10)),
                "mixamorig:Spine1", "tan")                            # BEDROLL across the top
        hand = wpos("mixamorig:RightHand", 0.5)
        if hand:
            add(cube((hand.x, hand.y, hand.z - 0.04), (0.028, 0.028, 0.10)), "mixamorig:RightHand", "char")  # knife handle
            add(cube((hand.x + fwd.x * 0.02, hand.y + fwd.y * 0.02, hand.z - 0.17), (0.02, 0.075, 0.17)),
                "mixamorig:RightHand", "steel")                       # curved KNIFE blade, held low
    else:
        # WORKER: cap + goggles + neck scarf + backpack + hammer
        ht = wpos("mixamorig:Head", 0.82)                              # CAP: low dome on the crown + a short brim
        if ht:
            dome = sph((ht.x, ht.y, ht.z + 0.005), 0.10); dome.scale = (1.12, 1.12, 0.62)
            add(dome, "mixamorig:Head", "cap")
            add(cube((ht.x + fwd.x * 0.11, ht.y + fwd.y * 0.11, ht.z - 0.015), (0.17, 0.11, 0.025)), "mixamorig:Head", "cap")  # brim
        sp = wpos("mixamorig:Spine1", 0.5)                             # BACKPACK + bedroll on the mid-back
        if sp:
            add(cube((sp.x + back.x * 0.13, sp.y + back.y * 0.13, sp.z + 0.02), (0.20, 0.13, 0.28)), "mixamorig:Spine1", "brown")
            add(cube((sp.x + back.x * 0.15, sp.y + back.y * 0.15, sp.z + 0.18), (0.22, 0.09, 0.09)), "mixamorig:Spine1", "tan")
        # (goggles removed — the forehead cube read as a weird block jutting off the face at 128px)
        nk = wpos("mixamorig:Neck", 0.3)                              # SCARF
        if nk:
            add(cone((nk.x, nk.y, nk.z + 0.01), 0.10, 0.078, 0.10), "mixamorig:Neck", "tan")
        hd = wpos("mixamorig:RightHand", 0.5)                         # HAMMER held low, head down
        if hd:
            add(cube((hd.x, hd.y, hd.z - 0.12), (0.028, 0.028, 0.26)), "mixamorig:RightHand", "brown")   # handle
            add(cube((hd.x, hd.y, hd.z - 0.26), (0.055, 0.11, 0.055)), "mixamorig:RightHand", "steel")   # head

    for o, bone in pieces:
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True); arm.select_set(True)
        bpy.context.view_layer.objects.active = arm
        b = arm.data.bones.get(bone)
        if b:
            arm.data.bones.active = b
        bpy.ops.object.parent_set(type="BONE", keep_transform=True)
    print(f"[scout_mixamo] dressed: {len(pieces)} kitbash pieces")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--idle", required=True)
    ap.add_argument("--run", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--preset", default="scout", choices=list(PALETTES))
    ap.add_argument("--work", default=None, help="optional 3rd clip (e.g. kneel-working.fbx) → 'work' stance")
    ap.add_argument("--attack", default=None, help="optional 4th clip (e.g. punching.fbx) → 'attack' stance")
    ap.add_argument("--death", default=None, help="optional 5th clip (e.g. Death.fbx) → 'death' stance")
    a = ap.parse_args(argv)

    global ZONE_SRGB, ZONE_COL
    ZONE_SRGB = PALETTES[a.preset]
    ZONE_COL = {k: tuple(v ** 2.2 for v in c) for k, c in ZONE_SRGB.items()}

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()

    arm, meshes, idle_act, _ = import_fbx(a.idle)
    if idle_act:
        idle_act.name = f"{a.preset}_idle"
    _rarm, _rmesh, run_act, run_new = import_fbx(a.run)
    if run_act:
        run_act.name = f"{a.preset}_run"  # (root drift is compensated at render time by hips-tracking)
    # drop the run's duplicate armature + meshes; keep its Action datablock
    for o in run_new:
        if o.type in {"ARMATURE", "MESH"}:
            bpy.data.objects.remove(o, do_unlink=True)
    work_act = None
    if a.work:                                          # optional 3rd clip → 'work' stance
        _warm, _wmesh, work_act, work_new = import_fbx(a.work)
        if work_act:
            work_act.name = f"{a.preset}_work"
        for o in work_new:
            if o.type in {"ARMATURE", "MESH"}:
                bpy.data.objects.remove(o, do_unlink=True)
    atk_act = None
    if a.attack:                                        # optional 4th clip → 'attack' stance
        _aarm, _amesh, atk_act, atk_new = import_fbx(a.attack)
        if atk_act:
            atk_act.name = f"{a.preset}_attack"
        for o in atk_new:
            if o.type in {"ARMATURE", "MESH"}:
                bpy.data.objects.remove(o, do_unlink=True)
    death_act = None
    if a.death:                                         # optional 5th clip → 'death' stance
        _darm, _dmesh, death_act, death_new = import_fbx(a.death)
        if death_act:
            death_act.name = f"{a.preset}_death"
        for o in death_new:
            if o.type in {"ARMATURE", "MESH"}:
                bpy.data.objects.remove(o, do_unlink=True)

    # NLA: idle → run → (work) → (attack) on one track (non-overlapping → only one active per frame)
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    trk = ad.nla_tracks.new()
    s1 = trk.strips.new("idle", 1, idle_act)
    run_start = int(s1.frame_end) + 10
    s2 = trk.strips.new("run", run_start, run_act)
    idle_lo, idle_hi = 1, int(s1.frame_end)
    run_lo, run_hi = run_start, int(s2.frame_end)
    work_lo = work_hi = 0
    last_end = int(s2.frame_end)
    if work_act:
        work_start = last_end + 10
        s3 = trk.strips.new("work", work_start, work_act)
        work_lo, work_hi = work_start, int(s3.frame_end)
        last_end = int(s3.frame_end)
    atk_lo = atk_hi = 0
    if atk_act:
        atk_start = last_end + 10
        s4 = trk.strips.new("attack", atk_start, atk_act)
        atk_lo, atk_hi = atk_start, int(s4.frame_end)
        last_end = int(s4.frame_end)
    death_lo = death_hi = 0
    if death_act:
        death_start = last_end + 10
        s5 = trk.strips.new("death", death_start, death_act)
        death_lo, death_hi = death_start, int(s5.frame_end)

    # Mixamo namespaces bones as mixamorig:/mixamorig9:/mixamorigN: (varies per export). dress() hard-codes
    # "mixamorig:", so normalise ANY prefix → "mixamorig:" across bones + vertex groups + action curves
    # together (rename all three consistently → deform binding + motion stay intact).
    src_pref = (arm.data.bones[0].name.split(":")[0] + ":") if arm.data.bones and ":" in arm.data.bones[0].name else "mixamorig:"
    if src_pref != "mixamorig:":
        for b in arm.data.bones:
            if b.name.startswith(src_pref):
                b.name = "mixamorig:" + b.name[len(src_pref):]
        for m in meshes:
            for vg in m.vertex_groups:
                if vg.name.startswith(src_pref):
                    vg.name = "mixamorig:" + vg.name[len(src_pref):]
        def _fcurves(act):  # Blender 5.x slotted actions: fcurves live under layers→strips→channelbags
            fcs = getattr(act, "fcurves", None)
            if fcs is not None:
                return list(fcs)
            out = []
            for lay in getattr(act, "layers", []):
                for st in getattr(lay, "strips", []):
                    for cb in getattr(st, "channelbags", []):
                        out.extend(cb.fcurves)
            return out
        for act in (idle_act, run_act, work_act, atk_act, death_act):
            if not act:
                continue
            for fc in _fcurves(act):
                if src_pref in fc.data_path:
                    fc.data_path = fc.data_path.replace(src_pref, "mixamorig:")
        print(f"[{a.preset}_mixamo] normalised bone prefix {src_pref} -> mixamorig:")

    zm = mats()
    for m in meshes:
        recolour(m, zm, joints_all="char" if m.name.lower().startswith("beta_joint") else None)
    dress(arm, zm, a.preset)

    bpy.ops.wm.save_as_mainfile(filepath=a.out)
    print(f"[{a.preset}_mixamo] saved {a.out}")
    print(f"IDLE_RANGE {idle_lo} {idle_hi}")
    print(f"RUN_RANGE {run_lo} {run_hi}")
    if work_hi:
        print(f"WORK_RANGE {work_lo} {work_hi}")
    if atk_hi:
        print(f"ATTACK_RANGE {atk_lo} {atk_hi}")
    if death_hi:
        print(f"DEATH_RANGE {death_lo} {death_hi}")


if __name__ == "__main__":
    main()

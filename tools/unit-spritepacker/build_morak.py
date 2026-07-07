#!/usr/bin/env python3
"""
build_morak.py — assemble a Raider source model from finished (textured) Mixamo character clips into
one rigged .blend ready for render_unit_blender.py. UNLIKE build_scout_mixamo.py this does NOT recolour
or kitbash — Morak is already game-ready art, so we keep his mesh + textures and just wire the clips as
stances: the walk is the movement stance, an optional attack clip (e.g. a cross-punch) the attack stance.

  blender --background --python build_morak.py -- \
      --walk   requests/source-resources/mixamo/Walking-Morak-inplace.fbx \
      --attack requests/source-resources/mixamo/CrossPunch-Morak-inplace.fbx \
      --out    requests/source-resources/unit-raider-t1.blend

Prints WALK_RANGE (feed idle+run) and ATTACK_RANGE (feed attack) as ABSOLUTE frames on the NLA timeline.
Textures are packed into the .blend so the render step needs nothing else on disk.
"""
import bpy, sys, argparse


def import_fbx(path):
    before = set(bpy.data.objects)
    before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    new_act = [a for a in bpy.data.actions if a not in before_act]
    arm = next((o for o in new if o.type == "ARMATURE"), None)
    return arm, (new_act[0] if new_act else None), new


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--walk", required=True)
    ap.add_argument("--attack", default=None, help="optional attack clip (e.g. CrossPunch) → 'attack' stance")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()

    arm, walk_act, _ = import_fbx(a.walk)  # base: rig + textured mesh + walk action
    if walk_act:
        walk_act.name = "raider_walk"

    atk_act = None
    if a.attack:  # import the attack clip, keep its Action, drop its duplicate rig + mesh
        _aarm, atk_act, atk_new = import_fbx(a.attack)
        if atk_act:
            atk_act.name = "raider_attack"
        for o in atk_new:
            if o.type in {"ARMATURE", "MESH"}:
                bpy.data.objects.remove(o, do_unlink=True)

    # NLA: walk → (attack) on one track, non-overlapping so only one strip is active per frame
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    trk = ad.nla_tracks.new()
    s_walk = trk.strips.new("walk", 1, walk_act)
    walk_lo, walk_hi = 1, int(s_walk.frame_end)
    atk_lo = atk_hi = 0
    if atk_act:
        atk_start = walk_hi + 10
        s_atk = trk.strips.new("attack", atk_start, atk_act)
        atk_lo, atk_hi = atk_start, int(s_atk.frame_end)

    bpy.ops.file.pack_all()  # embed the Mixamo textures into the .blend
    bpy.ops.wm.save_as_mainfile(filepath=a.out)
    print(f"[morak] saved {a.out}")
    print(f"WALK_RANGE {walk_lo} {walk_hi}")
    if atk_hi:
        print(f"ATTACK_RANGE {atk_lo} {atk_hi}")


if __name__ == "__main__":
    main()

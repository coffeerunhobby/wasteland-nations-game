#!/usr/bin/env python3
"""
add_stance.py — append one Mixamo clip to an already-assembled unit .blend as a new NLA stance strip
(e.g. a 'death' pose), then re-save. Same-character only (copies the action onto the existing rig — no
retargeting), with the mixamorigN: -> mixamorig: prefix normalization the build scripts use.

  blender <unit>.blend --background --python add_stance.py -- \
      --clip requests/source-resources/mixamo/<unit>/<Death>.fbx --name death --out <unit>-death.blend

Prints <NAME>_RANGE start end (absolute frames on the NLA timeline) to feed render_unit_blender.
"""
import bpy, sys, argparse


def fcurves(act):  # Blender 5.x slotted actions: fcurves live under layers->strips->channelbags
    fcs = getattr(act, "fcurves", None)
    if fcs is not None:
        return list(fcs)
    out = []
    for lay in getattr(act, "layers", []):
        for st in getattr(lay, "strips", []):
            for cb in getattr(st, "channelbags", []):
                out.extend(cb.fcurves)
    return out


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--clip", required=True)
    ap.add_argument("--name", default="death")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)

    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    before = set(bpy.data.objects); before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=a.clip)
    new = [o for o in bpy.data.objects if o not in before]
    act = [x for x in bpy.data.actions if x not in before_act][0]
    imp = next((o for o in new if o.type == "ARMATURE"), None)
    pref = (imp.data.bones[0].name.split(":")[0] + ":") if imp and imp.data.bones and ":" in imp.data.bones[0].name else "mixamorig:"
    if pref != "mixamorig:":
        for fc in fcurves(act):
            if pref in fc.data_path:
                fc.data_path = fc.data_path.replace(pref, "mixamorig:")
        print(f"[add_stance] normalised {pref} -> mixamorig:")
    for o in new:  # drop the imported duplicate rig+mesh; keep only the action
        if o.type in {"ARMATURE", "MESH"}:
            bpy.data.objects.remove(o, do_unlink=True)
    act.name = f"{a.name}_act"

    ad = arm.animation_data or arm.animation_data_create()
    trk = ad.nla_tracks[-1] if ad.nla_tracks else ad.nla_tracks.new()
    last = max((int(s.frame_end) for t in ad.nla_tracks for s in t.strips), default=0)
    start = last + 10
    s = trk.strips.new(a.name, start, act)
    print(f"{a.name.upper()}_RANGE {start} {int(s.frame_end)}")
    bpy.ops.wm.save_as_mainfile(filepath=a.out)
    print(f"[add_stance] saved {a.out}")


if __name__ == "__main__":
    main()

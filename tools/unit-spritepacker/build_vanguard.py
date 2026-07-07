#!/usr/bin/env python3
"""
build_vanguard.py — assemble the Clubber (Mixamo "Vanguard", a finished/textured armored soldier) into
one rigged .blend for render_unit_blender.py. Like build_morak.py this keeps the character's own mesh +
textures (NO recolour, NO body kitbash) and wires three clips as stances: idle → idle, walk → run
(movement), sword-attack → attack. UNLIKE Morak it also KITBASHES A SWORD into the right hand, oriented
so the blade rides the grip: parallel-ish to the ground on the walk, and swinging vertically on the
attack (both fall out of the clips once the blade is aligned to the hand's grip axis).

  blender --background --python build_vanguard.py -- \
      --idle   requests/source-resources/mixamo/Idle-Vanguard.fbx \
      --walk   requests/source-resources/mixamo/Walk-Vanguard-inplace.fbx \
      --attack requests/source-resources/mixamo/SwordAttack-Vanguard.fbx \
      --out    requests/source-resources/unit-clubber-t1.blend

The sword grip is exposed as CLI so it can be dialed by inspection without editing the file:
  --grip-rot "rx,ry,rz"  (deg, XYZ Euler applied in the hand bone's local frame; blade modeled along +Z)
  --grip-loc "x,y,z"     (offset in the hand bone's local frame, BU)
Pass --no-sword to build the base only (fast, for finding the hand bone / clip ranges first).

Prints IDLE_RANGE / RUN_RANGE (walk) / ATTACK_RANGE as ABSOLUTE frames on the NLA timeline.
Textures are packed into the .blend so the render step needs nothing else on disk.
"""
import bpy, sys, argparse, math
from mathutils import Vector, Matrix, Euler


def import_fbx(path):
    before = set(bpy.data.objects)
    before_act = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    new_act = [a for a in bpy.data.actions if a not in before_act]
    arm = next((o for o in new if o.type == "ARMATURE"), None)
    return arm, (new_act[0] if new_act else None), new


def find_bone(arm, substr):
    s = substr.lower()
    for b in arm.data.bones:
        if s in b.name.lower():
            return b.name
    return None


def steel_mat(name, srgb):
    """Flat-colour material that reads under workbench TEXTURE shading (used for Vanguard's own camo).
    The body is textured sRGB PNGs, so we give the sword a matching sRGB 1x1 base-colour image — store
    the sRGB value directly (colorspace sRGB) so it isn't double-darkened like a linear fill would be."""
    m = bpy.data.materials.new(name)
    m.diffuse_color = (srgb[0], srgb[1], srgb[2], 1.0)  # workbench MATERIAL-mode fallback
    m.roughness = 0.5
    img = bpy.data.images.new(name + "_tex", 8, 8)
    img.colorspace_settings.name = "sRGB"
    img.generated_color = (srgb[0], srgb[1], srgb[2], 1.0)  # solid fill via generated_color (survives pack_all; pixels= gets clobbered)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    tex = m.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    m.node_tree.nodes.active = tex                        # workbench TEXTURE mode reads the active image node
    m.node_tree.links.new(bsdf.inputs["Base Color"], tex.outputs["Color"])
    return m


def build_sword():
    """A simple arming sword modeled along +Z, HANDLE CENTERED ON THE ORIGIN so the hand wraps the grip
    (not the blade). The whole blade sits beyond the crossguard on +Z; pommel on -Z."""
    steel = steel_mat("sword_blade", (0.80, 0.82, 0.87))   # bright steel — survives the 128px downscale
    dark = steel_mat("sword_grip", (0.14, 0.12, 0.10))

    def box(loc, dims, mat):
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
        o = bpy.context.active_object
        o.scale = dims
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)  # bake dims → object scale = 1
        o.data.materials.clear(); o.data.materials.append(mat)
        return o

    pommel = box((0, 0, -0.095), (0.038, 0.038, 0.03), dark)    # pommel knob (butt end)
    grip = box((0, 0, -0.005), (0.024, 0.024, 0.15), dark)      # handle, centered on origin → in the fist
    guard = box((0, 0, 0.080), (0.13, 0.032, 0.028), dark)      # crossguard
    blade = box((0, 0, 0.375), (0.062, 0.020, 0.55), steel)     # blade, entirely beyond the guard
    tip = box((0, 0, 0.665), (0.030, 0.020, 0.06), steel)       # simple point
    for o in (pommel, grip, guard, tip):
        o.select_set(True)
    blade.select_set(True)
    bpy.context.view_layer.objects.active = blade
    bpy.ops.object.join()
    blade.name = "sword"
    return blade


def attach_sword(arm, ref_frame, blade_dir, roll, off, palm_seat):
    """Constructive grip: at the reference pose (the character faces +Y), aim the modeled blade axis
    (+Z) along `blade_dir` in WORLD space, drop the grip into the hand, then bone-parent keep_transform
    so the whole sword rides the hand. Every other frame's blade angle then falls out of the clip.
      blade_dir : world vector the blade points at the ref frame (e.g. 0,1,-0.35 = forward + a bit down)
      roll      : deg about the blade axis (spin edge/flat),  off : world offset (BU) at the ref pose."""
    hb = find_bone(arm, "RightHand")
    if not hb:
        print("[vanguard] WARNING: no RightHand bone — sword not attached")
        return
    bpy.context.scene.frame_set(ref_frame)
    bpy.context.view_layer.update()
    hand_world = arm.matrix_world @ arm.pose.bones[hb].matrix
    hand_pos = hand_world.translation
    # "toward the palm" = from the wrist bone toward the middle-finger bone (robust across poses)
    mb = find_bone(arm, "RightHandMiddle1")
    palm_dir = Vector((0, 0, -1))
    if mb:
        palm_dir = ((arm.matrix_world @ arm.pose.bones[mb].matrix).translation - hand_pos).normalized()
    sword = build_sword()
    d = Vector(blade_dir).normalized()
    aim = Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()  # +Z -> blade_dir
    roll_m = Matrix.Rotation(math.radians(roll), 4, d)
    pos = hand_pos + palm_seat * palm_dir + Vector(off)   # seat the grip into the palm, + optional world nudge
    sword.matrix_world = Matrix.Translation(pos) @ roll_m @ aim
    bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    sword.select_set(True); arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    arm.data.bones.active = arm.data.bones[hb]
    bpy.ops.object.parent_set(type="BONE", keep_transform=True)
    print(f"[vanguard] sword attached to {hb}  ref_frame={ref_frame} blade_dir={tuple(round(v,3) for v in d)} roll={roll} off={off}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--idle", required=True)
    ap.add_argument("--walk", required=True)
    ap.add_argument("--attack", default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--no-sword", action="store_true")
    ap.add_argument("--grip-frame", type=int, default=30, help="reference frame (in idle) to aim the grip against")
    ap.add_argument("--blade-dir", default="0,1,-0.35", help="world dir the blade points at the ref frame: x,y,z")
    ap.add_argument("--grip-roll", type=float, default=0.0, help="deg about the blade axis (edge/flat spin)")
    ap.add_argument("--grip-off", default="0,0,0", help="world offset (BU) at the ref pose: x,y,z")
    ap.add_argument("--palm-seat", type=float, default=0.03, help="BU to slide the grip from the wrist toward the fingers (seat it in the palm)")
    a = ap.parse_args(argv)
    grip_off = [float(x) for x in a.grip_off.split(",")]
    blade_dir = [float(x) for x in a.blade_dir.split(",")]

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()

    arm, idle_act, _ = import_fbx(a.idle)      # base: rig + textured mesh + idle action
    if idle_act:
        idle_act.name = "clubber_idle"

    _warm, walk_act, walk_new = import_fbx(a.walk)
    if walk_act:
        walk_act.name = "clubber_walk"
    for o in walk_new:
        if o.type in {"ARMATURE", "MESH"}:
            bpy.data.objects.remove(o, do_unlink=True)

    atk_act = None
    if a.attack:
        _aarm, atk_act, atk_new = import_fbx(a.attack)
        if atk_act:
            atk_act.name = "clubber_attack"
        for o in atk_new:
            if o.type in {"ARMATURE", "MESH"}:
                bpy.data.objects.remove(o, do_unlink=True)

    # NLA: idle → walk → (attack) on one track, non-overlapping (only one active per frame)
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    trk = ad.nla_tracks.new()
    s_idle = trk.strips.new("idle", 1, idle_act)
    idle_lo, idle_hi = 1, int(s_idle.frame_end)
    walk_start = idle_hi + 10
    s_walk = trk.strips.new("walk", walk_start, walk_act)
    walk_lo, walk_hi = walk_start, int(s_walk.frame_end)
    atk_lo = atk_hi = 0
    if atk_act:
        atk_start = walk_hi + 10
        s_atk = trk.strips.new("attack", atk_start, atk_act)
        atk_lo, atk_hi = atk_start, int(s_atk.frame_end)

    if not a.no_sword:
        attach_sword(arm, a.grip_frame, blade_dir, a.grip_roll, grip_off, a.palm_seat)

    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=a.out)
    print(f"[vanguard] saved {a.out}")
    print(f"IDLE_RANGE {idle_lo} {idle_hi}")
    print(f"RUN_RANGE {walk_lo} {walk_hi}")
    if atk_hi:
        print(f"ATTACK_RANGE {atk_lo} {atk_hi}")


if __name__ == "__main__":
    main()

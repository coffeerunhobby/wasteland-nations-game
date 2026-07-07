# Particle FX — the Terraria dust model, adapted ✨ OURS

Status: **spec + FX Lab shipped** · Owner request 2026-07-02: "do you know terraria particle fx?
I want you to make that. but we should do it properly in another screen, so that we do not break
anything in our loop. then import that stones, bullets, rockets into our own engine."

## 1. Research: why Terraria's effects feel so good

Terraria's juice comes from two deliberately *dumb* systems, spawned everywhere and culled fast:

| System | What it is | Physics | Look |
|---|---|---|---|
| **Dust** | Tiny (~4–8 px) short-lived quads, hundreds alive at once | velocity + gravity + drag, no collision for most types | rotates, **shrinks + fades out**, additive blend for hot things (fire, sparks, magic) |
| **Gore** | A few heavier chunks (debris, giblets) | gravity + tumble + ground bounce | normal blend, lives ~1–2 s |

The load-bearing habits, all of which we copy:

1. **Per-frame emission from projectiles.** A rocket doesn't *have* a smoke sprite — it *spawns
   flame + smoke dust every frame it flies*. The trail is a side effect of motion, so it bends,
   stretches and thins with speed for free.
2. **Impact = a burst, not an animation.** Landing spawns 6–20 dust in a cone/ring with randomized
   velocity. No authored explosion sheet needed for the small stuff.
3. **Fade × shrink together.** A particle at 30 % life is small *and* faint — reads as dissipation.
4. **Additive for energy, normal for matter.** Fire/sparks/muzzle glow are additive (they light
   up); smoke/rock chips/dirt are normal blend (they occlude).
5. **Hard budget, silent drop.** A global particle cap; when full, new spawns are simply skipped.
   Effects degrade gracefully under load instead of tanking the frame rate.
6. **Cheap randomness everywhere** — velocity, size, spin, lifetime all jittered per particle, so
   even a 6-particle puff never looks stamped.

## 2. Our adaptation — the hard boundary

> **FX are render-only. The deterministic sim (`shared/battle.ts`) never spawns, sees, or is
> affected by a particle.** Particles may use `Math.random()` freely — same rule as the death
> animation (combat.md): cosmetics ride the Pixi ticker, gameplay rides the 20 Hz sim clock.
> A replayed transcript therefore produces the *same battle* with *slightly different smoke* — by
> design, exactly like the position-hashed rubble variants.

FX are *driven by* what the renderer already observes from the sim (the same facts the battle
transcript records):

| Sim fact (render sync / transcript event) | Effect |
|---|---|
| projectile SPAWNS (stone leaves a tower/catapult) | `stoneLaunch`: dust kick + chips at the muzzle — the heave |
| projectile in flight (per frame) | trail: dust (stone) · tracer streak (bullet) · flame + smoke (rocket) |
| projectile leaves the sim (`hit`) | impact burst: rock chips (stone) · sparks (bullet) · **explosion** (rocket) |
| `fire` (a ranged shot leaves the muzzle) | muzzle flash (bullet/rocket class weapons) |
| `hit` with `src` (a MELEE strike on a structure) | `meleeHit`: additive impact ping + masonry chips + dust, at the fighter-meets-wall point |
| `destroy` (building falls) | explosion scaled by footprint + lingering smoke column |
| `death` (fighter falls) | small dust puff under the collapse |

The client battle records the transcript (`initBattle {record:true}`) and **uses it as the FX
event bus** — melee `hit` events carry the attacker's fighter id (`src`), so the renderer knows
where the strike landed without re-deriving any sim logic.

## 3. The engine: `client/src/engine/fx/Particles.ts`

`FxSystem` — one Pixi `Container` layer + a pooled particle array.

- **Particle**: position, velocity, gravity, drag (per-second retention), life/maxLife,
  scale × per-second scale rate, spin, fade power, optional flicker (fire), tint, blend.
- **Pool**: sprites are recycled (`visible=false` free list). Global cap **1000**; spawns beyond
  the cap are silently skipped (Terraria rule 5).
- **Textures**: generated once from `Graphics` (no art dependency): `dust` square, `soft` radial
  blob, `spark` sliver, `chip` rock shard.
- **Presets** (the public API — emitters, not particle types):
  `stoneTrail · stoneImpact · bulletMuzzle · bulletTrail · bulletImpact · rocketTrail ·
  explosion(x,y,size) · dustPuff · streakTrail`.
- Palette is wasteland-warm: tan dust `#b0a488`, rock `#6b6154`, flame `#ffd27a→#ff8c3a`,
  smoke `#54504a→#2e2c28`, sparks `#ffe9a0`.

## 4. The FX Lab (`?fx`) — the isolated test range

`client/src/ui/FxLab.tsx`, mounted from `main.tsx` when the URL has `?fx` — it **replaces** the
whole app, so nothing in the town/battle loop is even constructed. A dark firing range with a
launcher (left) and a target block (right):

- **Stone / Spear / Arrow** fly at their REAL sim speeds and lob arcs (`PROJECTILE`:
  440 / 640 / 900 px/s — the speed ladder), so the lab doubles as a feel-check of the sim's
  ballistics. **Bullet / Rocket** are lab-only kinds awaiting a weapon spec (hitscan-fast line /
  accelerating rocket). Each flies the range with its trail and lands its impact burst.
- **Flamethrower** — a 2.2 s held-trigger `flameJet` stream with hose waver: pure emission from
  the muzzle, no projectile entity at all (the dragon-breath school of Terraria weapons).
- **Explosion** button + **click anywhere** = explosion at the cursor.
- **Barrage** toggle — continuous random fire, the stress test.
- Live readout: alive particles / cap, FPS. Proves the budget holds before anything ships into
  the loop.

## 5. Import into the battle engine

`BattleStage` owns one `FxSystem`, layered **above** projectiles. Hooks (all in existing render
paths, zero sim changes):

- **Projectile flight is a per-FRAME view** (`renderProjectiles`, 2026-07-03 redo): the sim owns
  spawn/progress/impact at 20 Hz, and each view interpolates its position between the last two sim
  ticks (render runs one tick behind — invisible). Trails are **distance-metered**: one puff per
  `TRAIL_SPACING` px of travel (stone 10, arrow/spear 26), walked along each frame's motion segment
  — emission follows speed, never the tick rate. The old tick-stamped version teleported stones
  ~22 px (arrows 75 px!) per tick and stamped puffs at those points; every tower's first shot
  dragged a same-age bead-chain. Even spacing at any speed/frame rate makes that unreachable.
- projectile removed from `sim.projectiles` → impact burst at its last rendered point.
- ⏳ PARKED, very low priority: projectiles + FX still render ABOVE the whole scene (no iso
  occlusion behind tall sprites) — see isometric-rendering.md §Depth for the parked fix.
- `rubbleize` (building destroyed) → `explosion` scaled by footprint `n`.
- `corpsify` (fighter died) → `dustPuff`.
- `fx.update(deltaMS)` on the Pixi ticker — smoke keeps drifting even while the sim is paused or
  finished (cosmetic clock ≠ sim clock).

**Bullets, rockets, and the flamethrower** ship as engine-ready presets, proven in the Lab. The
sim's `ProjectileKind` is still `stone | arrow | spear` (spears and arrows are already wired in
battle: streak trail + dust-puff impact); when a firearm, rocket, or flamethrower weapon is
specced (units.ts / a new tower tier), wiring its visuals is one row in the trail/impact mapping —
the FX side is done. (Spec-first rule: adding the *weapon* is a mechanics change and needs its own
line in `docs/MECHANICS/combat.md` first.)

## 6. Budget & tuning defaults

| | count | life | notes |
|---|---|---|---|
| stone trail | 1 per 10 px travelled (≈44/s at stone speed) | 0.4 s | SOFT expanding puffs, α 0.32 — opaque quads read as a pebble bead-chain |
| stone impact | ~10 | 0.6–1 s | chips (gravity) + dust ring |
| spear/arrow trail | 1 per 26 px travelled | 0.15 s | faintest air streak — just enough to read speed |
| spear/arrow impact | 5–8 | 0.4–0.7 s | dust puff (spear thuds harder: 0.8× vs 0.5×) |
| flame jet | 8/tick held | flame 0.4–0.7 s, smoke 0.8–1.5 s, muzzle glow 0.1 s | heavy drag → ≈350 px reach; flame swells 2.4×/s as it cools |
| bullet trail | 2/tick | 0.15 s | additive sparks along the flight line |
| bullet impact | ~8 | 0.3–0.5 s | spark fan + dust |
| rocket trail | 3/tick | flame 0.25 s, smoke 1.6 s | flame additive shrink; smoke grows + rises |
| explosion ×1 | ~40 | flash 0.15 s → fire 0.5 s → smoke 2 s + debris 1 s | scaled by `size` |

Cap 1000 alive; a barrage of all three weapons + two explosions stays ≈ 400–600. If the cap is
ever hit in real play, drop trail emission first (halve counts), never impacts.

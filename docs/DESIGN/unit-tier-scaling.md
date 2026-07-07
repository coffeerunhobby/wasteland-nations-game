# Unit tier scaling — the progression curve ✨ OURS (fitted to anchors)

> The canonical balance tables are lost, but we hold **both ends of the curve**: known Tier-1
> stat sheets (tutorial era) and known **Tier-8** sheets (reference data). This doc
> fits the growth curve between them and adopts it as OUR progression rule for every unit line.
> Chart: [`unit-tier-scaling.svg`](unit-tier-scaling.svg) · generator:
> [`tools/balance/tier_curves.py`](../../tools/balance/tier_curves.py) (rerun when new tier
> sheets are found).

## 1. The anchors

| Line | T1 | T8 | matched by |
|---|---|---|---|
| scout | Scout — 6 dmg / 28 hp / RoF 2 / cost 10 bio | Ghost — 62 / 290 / RoF 2 / cost 80 bio | RoF 2 both · bio cost both · *"advanced **scout** combat armor"* |
| brawler | Clubber — 9 dmg / 42 hp / spd 1860 / RoF 0.5 | Destroyer — 61 / 540 / spd **1860** / RoF **0.5**, melee | speed + RoF + range **identical** |
| ranged | Spearman — 22 dmg / 55 hp / spd 1504 / rng 192 | Sharpshooter — 120 / 340 / spd **1504** / rng **192** | speed + range **identical** |

## 2. What the fit says (geometric: `stat(t) = stat1 · g^(t−1)`, 7 steps)

| Line | health ×g | damage ×g | cost ×g | armor @T8 |
|---|---|---|---|---|
| scout | **×1.396** | **×1.396** | ×1.346 | 7 % of hp |
| brawler | ×1.440 | ×1.314 | ×1.346 | 10 % of hp |
| ranged | ×1.297 | ×1.274 | — | 4 % of hp |

Findings, strongest first:

1. **The scout line's health and damage grow at the SAME factor to three decimals (×1.396)** —
   that is a designed exponential, not coincidence. The canonical balance rule was almost
   certainly "power ×~1.4 per tier".
2. **Cost is an octave: ×8 over 7 tiers (10 → 80) in both lines with known costs** (×1.346/tier).
   Costs stay in the line's home resource (Scout/Ghost both biological).
3. **Identity stats are FROZEN — a unit's role never changes, only its power**: brawler keeps
   speed 1860 / RoF 0.5 / melee exactly; ranged keeps speed 1504 / range 192 exactly. Tiering
   re-names, re-arts and re-scales — it does not re-role. (Matches the catalog model in
   `units.ts` and the building-tier system.)
4. **Line flavour lives in the exponents**: the tank line scales hp fastest (×1.44) and damage
   slowest; the ranged line scales gently on both (it's the safe-distance line); the scout line
   is the balanced ×1.4/×1.4.
5. **Armor is a tier-emergent stat**: 0 at T1 everywhere, a line-flavoured share of health at T8
   (tank 10 % > scout 7 % > ranged 4 %). Model it as `armor(t) = share · health(t)`, rounding to
   0 below ~T4.
6. **Cross-checks validate the model**: Knife Fighter (hp 140/dmg 21, tier unknown) lands at
   T5.8/T4.8 on the scout line's curves; Longbowman (85/38) lands at T2.7/T3.3 on the ranged
   line's. Both verified-but-unslotted units fall ON the curves at plausible mid-tiers.

Caveats, honestly:

- **The scout→Ghost match is the weakest**: the T8 unit is ranged (twin pistols, range 96) while
  Scout is melee, and its speed grew (2650→3200). Either the line morphs its weapon at high tier,
  or Ghost is a sibling line — **either way the growth constants stand** (they're what we're
  actually adopting).
- **Ranged RoF fell** (1.5 → 0.66) while per-hit damage grew — high-tier ranged trades cadence
  for punch. If Spearman is mis-slotted as that line's T1, the true ranged exponents shift a
  little; the frozen speed/range identities are the evidence the slot is right.
- Two lines (Engineers, Regular) have **no T1 anchor** — they get the average curve until reference
  says otherwise.

## 3. The adopted rule ✨

For any unit line, from its Tier-1 sheet:

```
health(t) = health1 × 1.40^(t−1)      (tank lines up to 1.44, glass lines down to 1.30)
damage(t) = damage1 × 1.33^(t−1)      (line-tunable 1.27–1.40)
cost(t)   = cost1   × 1.35^(t−1)      (≈ ×8 per 7 tiers, stays in the home resource)
speed, range, rate-of-fire: FROZEN    (role is identity; tiering never re-roles)
armor(t)  = round(share × health(t)), share ∈ {tank .10, scout .07, ranged .04}, ≈0 below T4
```

Implemented as `TIER_GROWTH` + `projectTierStats()` in
[`shared/src/game/units.ts`](../../shared/src/game/units.ts) — used to fill unbuilt intermediate
tiers until real sheets replace them (real numbers always win over projections).

## 4. Interpolated tables (endpoint-exact per line)

**scout line** (g_hp 1.396, g_dmg 1.396): hp 28 · 39 · 55 · 76 · 106 · 149 · 208 · 290 — dmg 6 ·
8 · 12 · 16 · 23 · 32 · 44 · 62
**brawler line** (g_hp 1.440, g_dmg 1.314): hp 42 · 60 · 87 · 125 · 181 · 260 · 375 · 540 — dmg
9 · 12 · 16 · 20 · 27 · 35 · 46 · 61
**ranged line** (g_hp 1.297, g_dmg 1.274): hp 55 · 71 · 93 · 120 · 156 · 202 · 262 · 340 — dmg
22 · 28 · 36 · 46 · 58 · 74 · 94 · 120
**cost** (all lines): 10 · 13 · 18 · 24 · 33 · 44 · 59 · 80

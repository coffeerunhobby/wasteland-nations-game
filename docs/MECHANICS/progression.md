# Player Progression — XP & levels (rules spec)

**Status:** ✨ OURS. Implemented by [`shared/src/game/progression.ts`](../../shared/src/game/progression.ts)
(imported identically by client and server). This is the canonical leveling curve.

## The curve

Total (cumulative) XP required to **be** level `L` is an exponential, closed-form — no running
sum or integral:

```
xpForLevel(L) = a · r^L
```

with named constants:

| symbol | constant   | value | meaning                                    |
| ------ | ---------- | ----- | ------------------------------------------ |
| `a`    | `XP_BASE`  | 40    | base coefficient — total XP at level 0     |
| `r`    | `XP_GROWTH`| 1.7   | growth per level (each level costs `r`×)   |

Retuned twice (✨ owner, 2026-07-04). From `a=20, r=1.5`: *"the level progression is too fast"* —
that tuning paid level 1 on the first quest and level 9 barely into chapter 2. The interim
doubling tune (`a=25, r=2`) fixed the early pace but made the tail brutal (level 13 ≈ 205k XP);
`a=40, r=1.7` keeps the slowed early game (level 1 after ~two quests, chapters 1–2 ≈ level 5)
with a climbable ladder (level 10 ≈ 8k).

## Inverse — level from total XP

```
levelForXp(xp) = floor( log(xp / a) / log(r) )
```

`log` is the natural log in code, but **any base works** — it cancels in the ratio. The general
`a`/`r` form drops in directly if we ever retune the curve. `xp ≤ a` returns level 0.

## Exact internally, round only at the interface

The forward curve is stored and computed **exact** (`a · r^L`, no rounding) everywhere in the
rules library, the simulation, and persistence. **Rounding is a display concern** — the UI is the
only place that rounds, via `xpForLevelDisplay(L) = round(xpForLevel(L))`.

This matters because rounding the forward and then inverting it can disagree by one level at a
rounding boundary. Keeping the stored math exact makes `xpForLevel` and `levelForXp` provably
consistent: `levelForXp(xpForLevel(L)) === L` for all `L ≥ 0`. The rounded values are presentation
only and never feed back into level decisions.

## Sample values (displayed = rounded `a·r^L`)

| level | total XP | level | total XP |
| ----- | -------- | ----- | -------- |
| 0     | 40       | 7     | 1 641    |
| 1     | 68       | 8     | 2 790    |
| 2     | 116      | 9     | 4 744    |
| 3     | 197      | 10    | 8 064    |
| 4     | 334      | 11    | 13 709   |
| 5     | 568      | 12    | 23 305   |
| 6     | 966      | 13    | 39 619   |

## API

- `xpForLevel(level)` — exact total XP to reach `level`.
- `levelForXp(xp)` — level reached at total `xp` (floored).
- `xpForLevelDisplay(level)` — rounded forward value, **UI only**.
- `levelProgress(xp)` — `{level, into, span}`: the badge level plus exact progress INTO it
  (the HUD's `into / span XP` bar). Level 0 measures from 0 XP — the 40-XP anchor sits below
  the first threshold (`xpForLevel(1)` = 68), so a fresh commander reads `0 / 68 XP`.
- `XP_BASE` (`a` = 40), `XP_GROWTH` (`r` = 1.7) — the two tunables.
- `repLevelForPoints(points)` / `repPointsForLevel(L)` / `REP_LEVEL_COEFF` — the reputation
  level curve (next section).

## HUD display — the badge is the RAW curve level

The player-panel badge shows `levelForXp(xp)` directly (no ±1 offset). A fresh commander is
level 0 (a nobody in the wasteland) and earns level 1 after roughly the first two quests.
*(History: the pre-retune tune `a=20, r=1.5` happened to hit the reference Tier-8
datapoint — XP 19457 ↔ a level-16 matchup — exactly. The 2026-07-04 slowdown deliberately gives
that up: our pacing is ✨ OURS; the canonical design itself handed out level 3 within the first battle
tutorial, which is precisely what the owner found too fast.)*

**Retune invariant:** `levelSeen` (the highest badge acknowledged on the LEVEL UP screen) is
clamped to `levelForXp(xp)` at load — a slower curve can lower a save's badge, and the levels it
re-crosses must raise the screen (and pay their gold) again.

## The LEVEL UP screen

Crossing a level raises a full-screen congratulations panel (chapter-panel plates): **"LEVEL N"**
banner over celebration art, *"You reached level N! Your colony is expanding and the wasteland
will be yours for the taking."* (exact wording), CONTINUE. Engine side: the highest
**acknowledged** badge (`levelSeen`) persists with the save; the pending screen is derived in
`emitQuest` (`levelForXp(xp) > levelSeen`), so every XP faucet is covered and a popup missed at
reload re-raises on the next boot. Multi-level jumps show ONE screen (the top level). It queues
behind CHAPTER COMPLETE when both fire off one reward, and waits for an open battle to close.

- ✅ **Reward: 5 Gold per level crossed** (`LEVEL_UP_GOLD`; adopted by owner 2026-07-04) —
  shown in the REWARD row and **paid on CONTINUE**, atomically with banking `levelSeen`, so it
  grants exactly once even across missed-popup reloads. A multi-level jump pays per level.
- ⏳ **SHARE button** — waits for the social update.
- ⏳ Art: `client/public/ui/levelup.png` (art requested); the slot degrades to a dark plate.

## Reputation level — fitted from the canonical leaderboard

The HUD's second badge (rep level + total rep points, and the leaderboard's laurel column) runs a
**quadratic** threshold curve: **level `L` is held from `52·L²` points**, i.e.
`repLevel = floor(sqrt(points / 52))` (`repLevelForPoints` / `REP_LEVEL_COEFF` in
`shared/src/game/progression.ts`).

**Evidence** (owner-supplied LEADERBOARD capture, 2026-07-04 — ten (points → level) rows):

| points | level | | points | level |
| ------ | ----- |-| ------ | ----- |
| 19 521 | 19    | | 15 834 | 17    |
| 18 701 | 18    | | 15 653 | 17    |
| 18 230 | 18    | | 15 573 | 17    |
| 17 848 | 18    | | 15 281 | 17    |
| 16 261 | 17    | | 16 238 | 17    |

The rows pin the coefficient to `c ∈ (51.80, 52.87]` — **52 is the only integer in the window**,
and `52·L²` reproduces all ten rows exactly. The quadratic *family* is our inference (the
spacing is far too even for an exponential); the canonical true formula wasn't shown. Sample
thresholds: L1 = 52 · L2 = 208 · L5 = 1 300 · L10 = 5 200 · L17 = 15 028 · L18 = 16 848 ·
L19 = 18 772.

The capture also confirms the **laurel badge art tiers** on the leaderboard (gold/silver/bronze
laurels by rank) — art for a future leaderboards screen.

## Gold — the premium currency (canonical sources) ✨

**Gold enters the economy from exactly THREE sources** (owner, 2026-07-02; level-ups added
2026-07-04 — "we should also repay level up with 5 gold"):

1. **Chapter endings** — the final quest of a chapter may reward gold (e.g. chapter 1's closing
   "Build a House" pays 5g).
2. **Level-ups** — `LEVEL_UP_GOLD` (5g) per level crossed, collected on the LEVEL UP screen's
   CONTINUE (the canonical design paid exactly this).
3. **Real-money purchase** (monetization).

**Nothing else dispenses gold.** Battles, wreckage, scavenging, drop tables, and ordinary quest
rewards must never include it — battle results don't even show a gold row. Gold *sinks* (premium
instant-buys like the 20g blueprint units, speed-ups) are unaffected; this rule is about *faucets*.

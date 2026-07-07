# Combat — deterministic timed-arena raid + replay

> Implements the combat decision in
> [ADR-0001](../ADR/0001-tech-stack-and-architecture.md): a **deterministic, fixed-timestep,
> seeded-RNG** battle simulation with **client replay** (the Clash-of-Clans / Backyard Monsters
> model), *not* live netcode. The same `@wn/shared` sim runs on the client (instant preview /
> replay) and the server (authoritative result).
>
> ✨ marks successor-original design. Unit numbers live in [`shared/src/game/units.ts`](../../shared/src/game/units.ts);
> building HP/armor in the catalog. This doc is the **sim contract** those numbers feed.

---

## 1. What combat is

Combat is a **separate, full-screen, timed isometric arena** — the build/economy HUD is gone. You **attack** an enemy base (raiders or another player's snapshot) by deploying squads
and directing them at structures; you win reputation by **destroying buildings** before the clock
runs out.

Two surfaces, **one engine**:

| Surface | Who acts | When | This doc |
|---|---|---|---|
| **Attack (offense)** | You, live | You raid a base | §3–§9 — the core loop |
| **Replay / defense** | Nobody live | You watch a stored battle (you attacked, *or* you were attacked while offline) | §10 |

The tutorial's combat beat is **offense** — *"Attack Axle's Raiders"* (quest chain). The
"watch what happened when you were raided" defender beat reuses the **same replay path** (§10).

---

## 2. A battle is three frozen inputs → one reproducible outcome ✨

```
Battle = {
  seed,                 // PRNG seed (e.g. mulberry32) — the ONLY source of randomness
  defenderSnapshot,     // enemy base layout + garrison, captured at attack-start, immutable
  commands[]            // ordered, tick-stamped order log (both sides; §6)
}
```

Run the sim over that triple and you get the **same** result, casualties, loot and frame-by-frame
motion on any machine, any time. **Nothing per-frame is persisted** — only the command log (a few
dozen rows). To replay, re-run the sim. This is what makes "replay the exact same times and steps"
literally true and gives us cheat-resistance + spectate/revenge UX for free (ADR-0001).

---

## 3. The clock — ticks, not seconds ✨

- **Fixed timestep: 20 Hz.** Every order is quantized to a **tick**, never a wall-clock time.
- **Battle length: 5:00 → 6000 ticks.** The canonical clock **scales with level/matchup**:
  **4:00** at levels 13–14 (all three promo battles) but **5:00** at a level-16 Tier-8
  PvP raid — so our 5:00 matches the canonical mid-game value; early battles should
  shorten toward 4:00 when matchup scaling lands (§13). The canonical design also showed an **END
  ATTACK** button under the clock (leave early, eat the negative rep).
  `tick = floor(seconds × 20)`; e.g. `01:35` → tick `1900`.
- The loop is `for tick = 0 … 6000`. It **ends early** if the win condition is met (§8); otherwise
  tick 6000 is the **hard stop** and the defender holds.
- No `Date.now()` anywhere in the sim — the tick *is* the clock.

---

## 4. Spatial model

The arena is the same 2:1 iso grid as the home base (see
[isometric-rendering.md](isometric-rendering.md)); the renderer is `client/src/engine/BattleStage.ts`.
The sim works in **grid space**. Unit spatial stats are stored in the reference scale and
mapped to tiles by the helpers in `units.ts`:

- `speedTilesPerSec(stats) = speed / 1000` — tiles travelled per second (× per-tick = ÷20).
- `rangeTiles(stats)` — `1` for melee (adjacent), else `range / 64` (e.g. 192 → 3, 216 → 3.4).

---

## 5. Deployment

- **Scout before you strike** (owner, from the canonical target screen): an enemy base offers
  two buttons — **View Colony** and **Attack**. Humans will not commit troops blind; *View Colony*
  opens the base read-only so the raider can case the layout (tower rings, the richest targets, an
  approach that gets loot and gets OUT) before choosing *Attack*. The attack then freezes the
  `defenderSnapshot` (§2). → v1 needs a pre-battle base-view screen with those two actions.
- **The region-map target infobox**: clicking a base on the
  territory map opens a steel infobox beside it — **name plate**, a level badge, **"Difficulty:"**
  (colour-rated), and the big orange **ATTACK!** button; *View Colony* joins it **after the
  tutorial** (the tutorial shows Attack only). Bases render as framed portrait cards
  with a level badge and a coloured ground-glow (green = yours, red = hostile). *(v1: infobox with
  name/difficulty/ATTACK! is live in `RegionMap`; View Base appears once the base viewer exists;
  card frames/badges are an art pass.)*
- The starter unit is the **Scout**, deployed in **squads of 10**. You stage a count with
  the deploy card's **`+` / `+ Max`** steppers, then **place the squad by clicking a tile** —
  manual placement, not auto-spawn.
- **Up to SIX squads, "separately or in unison"** (first-party promo card + HUD): the
  battle bar shows **six numbered squad slots** + **SELECT ALL**; each left-edge squad card has its
  own **`+ MAX`** and a **deployed/available** count. Higher slots are a progression track —
  locked slots read **"Unlocked at Tier 3" / "Unlocked at Tier 4"** (gating building, likely
  the Martial Hall). *(v1 fields one squad pool; the six-slot bar is the upgrade path.)*
- **Where you may drop** (the `🚫` markers + range rings): **open ground only.** You
  CANNOT teleport onto a **building/rubble footprint**, a tile a unit already holds, or **inside a live
  defense tower's range ring**. Each tower shows its ring while you're staging — the canonical design paints
  the whole covered approach as a **red danger overlay**, matching our red rings; radius =
  the tower's `range` in tiles (the canonical **range 192 → 3 tiles**, see `rangeTiles`).
- **The defender's arsenal is four tower types**: **Cannon Tower**,
  **Rocket Tower**, **Sniper Tower** (all seen at Tier 8; one Cannon at Tier 5 — tiers vary per
  instance), and the **Rubble Catapult** (a stone-lobber). Rocket/Sniper give the future
  `rocket`/`bullet` projectile kinds canonical owners; our stone-arc tower matches the catapult.
  Overlapping rings = overlapping fields of fire. (Roads/rubble are also excluded once bases carry them.)
  Implemented in `BattleStage.canDeployAt()` / `drawDeployOverlay()`.
- The **Martial Hall** gates how many troops you may field per wave; you send the rest in later
  waves. → a deploy command can only spend units you currently have staged.
- Each deploy is one **command** (§6) stamped at the tick it happened.

---

## 6. Command schema ✨

One row per player order, side-tagged so the **same log supports async and (future) live PvP**:

```ts
interface BattleCommand {
  tick: number;            // 0..6000, when the order fires
  side: 'atk' | 'def';     // 'def' is empty for async raids today; reserved for live PvP
  unitIds: number[];       // which staged units this order moves
  gx: number; gy: number;  // target tile (a point on the ground, or a building's footprint)
}
```

Today's async raid produces only `side:'atk'` rows; the passive defender (§10) issues none. Live
PvP later just interleaves `side:'def'` rows into the same array — **no format change**.

---

## 7. Targeting — COMMAND-DRIVEN squads

**Deployed squads do NOT auto-run** (a squad dropped at
the west edge holds its spawn point for many seconds while the player works elsewhere). Combat is
command-driven:

- **Deploying stages a SQUAD** into the next of **six bottom-bar squad slots**; the **first squad is
  auto-selected** (leftmost slot lit after the first drop; the bar also carries a
  **SELECT ALL** button — later). A squad with no order **stands idle** at its drop point.
- **Click an enemy building = order the SELECTED squad to attack it** (red reticle;
  promo card — *"CONTROL THE TARGET OF THEIR DESTRUCTION!"*; several buildings carrying
  simultaneous red target badges = one per squad). The squad paths there and engages. When the
  target falls the squad goes **idle again and awaits a new order** — no auto-retarget.
- **The AI side needs a COMMANDER.** With idle-by-default, any sim-driven side (Axle's raiders in
  the defend battle; bot armies later) must be driven by an order generator. v1 ships a
  **deterministic heuristic commander** (each idle squad → nearest standing enemy building, ties by
  index) running inside the sim step — pure function of state, so replays regenerate identical
  orders. The **neuroevolution commander** ([ai-attacker-brain.md](ai-attacker-brain.md), separate
  effort) plugs into the same order interface later.
- Orders are **tick-stamped `order` commands** in the same command log as deploys (§6) — a replay
  is still just the log.
- Tactical advice surfaced by the canonical design: *"always kill defensive towers first"* — a
  player heuristic, not a sim rule.
- Tactical advice surfaced by the canonical design: *"always kill defensive towers first"* — a
  player heuristic, not a sim rule.
- **Hover infobox**: mousing over an enemy building in attack
  mode opens a small target infobox — **building name, `Tier: N`, "Dropped Parts:"** with the
  instance's item icons (drops are per-instance, frozen in the snapshot — see
  [salvage.md](salvage.md) §2). The scouting surface for choosing a focus-fire target.

---

## 8. The sim loop (per tick)

Deterministic order, every tick:

1. **Apply commands** stamped at this tick (set/raise targets, spawn staged squads).
2. **Acquire targets** for any idle entity (§7).
3. **Move** each unit `speedTilesPerSec/20` tiles toward its target until within `rangeTiles`.
4. **Attack**: an entity whose `fireRate` cooldown is ready deals
   `damagePerHit(attacker, targetArmor)` (= `max(1, damage − max(0, targetArmor − armorPen))`,
   from `units.ts`). Ranged units check line/range; melee require adjacency.
   **Cooldowns never bank credit** (owner bug report, 2026-07-03): an idle weapon's cooldown decays
   to **0 and stops** — it does not go negative while waiting for a target. So a tower's first shot
   fires the moment a target enters range, and every later shot follows `fireRate` honestly. (The
   old unclamped decrement banked the whole idle time: on first acquisition a tower machine-gunned
   a stone EVERY TICK until the debt was paid — read as "ghosted" double shots.)
5. **Resolve deaths**: HP ≤ 0 → unit removed (**casualties are permanent**, ✨), building → rubble
   + **drops parts** (§9).
6. **Accrue reputation** from buildings destroyed this tick (§9).
7. **Check win** (§9). If met, end; else continue. At tick 6000, hard stop.

---

## 9. Scoring = reputation, loot, and win condition ✨

**Two audiences, two currencies** ✨ (owner, 2026-07-01). The game is designed to be played by
humans *and* by AI commanders (§10, [ai-attacker-brain.md](ai-attacker-brain.md)) — they read
**different numbers off the same sim**, so neither score is compromised for the other:

| Axis | Who it's for | What it is |
|---|---|---|
| **Reputation** | humans | the chess axis: **lost / even / won**, one legible slider |
| **Loot** | humans | the scavenger axis: *"get in, grab it, get OUT ahead"* |
| **Efficiency** | AI / leaderboards | ticks-to-HQ, casualties, per-event timing — read from the battle transcript (`BattleEvent`), **never part of the human score** |

Humans don't care whether a raid took 31s or 45s — an optimizer does. So **time is never scored
directly**; it matters to humans only **through risk** (every extra second under tower fire = more
casualties = a worse haul). The AI racing the HQ and the human milking loot optimize the same sim.

**Reputation — the chess axis**, *not* Clash-style stars:

- A horizontal **reputation meter** runs **negative → positive**, skull at center (the
  canonical endpoints were **per-matchup** — `−40…+34`, `−37…+37` — presumably off the level/power
  delta). **Ours: FIXED symmetric `−37…+37`, both modes, every matchup** (✨ owner, 2026-07-04:
  *"lets do −37 +37 always. no more weird numbers"* — the symmetric pair IS one of the attested
  examples). Live readout *"Current Reputation Gained: N"* updates as you destroy (verbatim
  tooltip: *"The more buildings you destroy, the more your reputation will be affected!"*).
- **Defence is the raid mirrored** (✨ owner, 2026-07-04): the bar **starts FULL at +37** and falls
  **only as YOUR buildings are destroyed** — dead raiders don't score, it's purely how much of the
  town still stands (`repMax − range·lostFrac`). Losing the central well is an instant rout (−37).
  `battleRep()` scores both modes in the viewer's perspective, so the bar renders the value directly
  (never mirrors).
- You **start in the red and earn rep back by destroying** (Ethan Tyler: *"destroying
  buildings causes you to gain rep"*; the bar reads **−14 at battle start** vs a level-1
  warcamp). Leaving immediately = taking the full negative → a loss.
- **The bar turns BLUE past the skull = enemy defeated** (first-party tutorial verbatim:
  *"Destroy enemy buildings and towers to raise your reputation into the blue and win!"* ·
  *"Once the Reputation Bar is blue, you have defeated an enemy."*). Blue-past-even IS the win
  condition on screen — first-party confirmation of the `rep ≥ 0` rule below. Note "buildings
  **and towers**": defensive structures are rep sources like everything else.
- **Mapping** ✨: `rep = round(lerp(minRep, maxRep, destroyedFraction))`, where `destroyedFraction`
  is the weighted share of enemy buildings destroyed (bigger footprint = heavier; the central
  HQ/Well is the largest, so it moves rep most). `minRep`/`maxRep` come from the matchup.
- **Win = you got at least even: `rep ≥ 0`** (✨ owner: *"humans need at least to get even"*) —
  ending exactly at 0 is scraping even, not a defeat. The objective is **reputation + resources,
  NOT a kill**: destroying any one building — even the central HQ/Well — does **not** end or win
  the raid; the central is just the richest target (heaviest rep weight + best loot). The raid
  **ENDS** when the field is cleared, you run out of units, or the clock hits 6000; then a
  **battle-details panel** shows and **all units are swept off the field**.
- **The canonical results screen is the "BATTLE LOG"**: a scrollable **RECOVERED PARTS** grid (count-badged part cards), **REPUTATION LOST:
  N** (a rep loss is a first-class stat, skull icon), **resources WON IN BATTLE** (bio/water/mech),
  **CLAN POINTS**, a **PARTS DISCOVERED** strip (*"You have more parts. MORE…"*), **GO HOME** +
  **GET SOME HELP!** (social CTA). That battle is the **Pyrrhic-profit proof**: the attacker
  LOST 4 rep at the clock yet hauled **923/921/927** resources + 20-odd part stacks — loot and
  reputation settle **independently**, first-party. Our victory screen (§ above) is this panel's
  descendant.

**Loot — the scavenger axis** ✨:

- Destroyed enemy buildings **drop parts** —
  biological/water/mechanical + named salvage components. This is the in-combat half of the salvage
  pillar (see planned `salvage.md`).
- **Survivors carry the loot out** ✨: bulk salvage is `carried = min(dropped, survivors ×
  CARRY_CAP)`; **named parts are ONE per survivor** (owner, 2026-07-02) — each attacker who walks
  out hauls exactly one part, and the **player picks which** on the victory screen's "Parts
  Discovered" strip (canonical victory screen: hero art, BATTLE DETAILS, rep skull badge,
  "Resources Won in Battle", "Parts Discovered" cards + "You have more parts / MORE…"). Pre-fill =
  *needed*-marked items first, then destruction order; steppers adjust; the engine default is the
  same pre-fill (salvage.md §2). Dead attackers carry nothing — so casualties cost you **twice**
  (the training cost of the unit *and* the haul it would have carried), and the *profit* of a raid
  is `carried − casualties × trainingCost`, not the raw drop. This is what makes over-committing a
  real decision instead of the dominant strategy, and makes time matter *diegetically* (longer
  under fire → more deaths → lighter haul) without ever scoring the clock.
- **Defence spoils are automatic** ✨ (owner, 2026-07-02): a defence's parts + resources are
  credited on resolution, no carry rules (it's your own ground) — the defend replay is **view-only**
  (§10), never a claim flow.
- **Battles NEVER drop gold** ✨ (owner, 2026-07-02): gold is the premium currency and is dispatched
  **only** at **chapter endings**, **level-ups** (5g each), and via **real-money purchase** —
  never from battle loot, wreckage, scavenging, or drop tables. (Canonical rule:
  [progression.md](progression.md).)
- *(v1: the shared sim computes `lootDropped/lootCarried/survivors` in `BattleResult`; the client's
  size-based resource mix in `BattleStage.buildResult()` shows the typed haul. Crediting it to the
  town economy is a follow-up.)*

---

## 10. Defense & replay ✨

The defender is **offline** when raided (async). So:

- **Passive defender** — the defender issues **no live commands**. Their input is the
  `defenderSnapshot`: base layout + which units are **garrisoned** + tower placements. Towers and
  garrison auto-engage by the §7 rule. Weak **colonist** defenders (combat stats *well below*
  Scouts — e.g. range 1, low damage/HP — to be slotted in `units.ts`) defend the home if no
  soldiers are garrisoned.
- **Replay** is the *same* `BattleStage` running in **playback mode**: instead of live pointer
  input it feeds the stored `commands[]` into the §8 loop tick-by-tick. Add a small transport bar
  (play / pause / ▶▶ speed / 0:00–5:00 scrubber). The defender watches their raid later → revenge
  UX.
- **The revenge loop is canonical**: losing a defence pops a full-art **"DEFEAT!"** panel
  over the town — *"KAMALUDIN ATTACKED YOU! You failed to protect your **town hall and well**,
  and your colonists were forced to run to the hills."* — with **RESOURCES LOST IN BATTLE**
  (−2230/−2276/−2268 at Tier 8!), **REPUTATION LOST**, and a big orange **TAKE REVENGE** button.
  Defence lose-condition named: *town hall AND well*. Losses are symmetric with raid winnings.
- **Live PvP** (future) is the same engine with a non-empty `side:'def'` command stream (§6),
  gated by both players being online — layered on with no format change.
- **AI-generated raids** — an evolved neural commander can drive the attacker instead of a human,
  producing an ordinary command log (the replay the defender watches). See
  [ai-attacker-brain.md](ai-attacker-brain.md).

---

## 11. Determinism guardrails (non-negotiable)

The sim MUST be reproducible across machines and runs (ADR-0001):

- **Seeded PRNG only** — one generator seeded from `seed`. No `Math.random`, no `Date.now`.
- **Deterministic iteration** — process entities in a stable id order each tick; never rely on
  `Set`/`Map`/object-key insertion order, never on array order that depends on spawn timing.
- **Stable tiebreaks** — equal-distance targets, simultaneous deaths, etc. resolve by **entity id**.
- **Float discipline** — `+ − × ÷` and `sqrt` are IEEE-754-stable in V8; **avoid transcendentals**
  (`sin`/`cos`/`atan2`) in the hot path or replace with fixed lookup tables. Prefer squared-distance
  comparisons over `sqrt` where possible.
- **No UI coupling** — the sim emits events; React/Pixi render *from* sim state and must never feed
  back into it (ADR-0001: "React must never re-render on the game tick").
- **Result hashing** — store a hash of the final state with the replay to detect divergence between
  client preview and server authority.

### Two-renderer teardown — DON'T destroy the raid app (Pixi v8)
The raid runs a **second WebGL `Application`** beside the always-on town stage (`IsoStage`).
**`destroy()`-ing it irreparably corrupts the town renderer** — Pixi v8 shares global GL/batcher
state across `Application`s, so the town's `render()` then throws forever (`Cannot read properties of
null (reading 'renderPipeId')`, GL system nulled) and you get a **black screen on "back to town".**
This is NOT cosmetic and does NOT recover; in-place repair fails (the GL system is gone).

**Fix:** create **one** `BattleStage` for the page lifetime and **reuse it** — `close()` stops the
loop and detaches the canvas but keeps the app alive; `reopen()` re-attaches + rebuilds the field.
The raid renderer is never destroyed during play, so the town is never corrupted. (`BattleScreen`
holds the single instance; see `BattleStage.close()`/`reopen()`.) `destroy()` + `guardTeardownError()`
remain only for genuine page teardown. The deeper option is one shared renderer for both stages.

---

## 12. Tutorial integration

- Beat: *"Attack Axle's Raiders"* (chapter chain) — **IMPLEMENTED 2026-07-04**: Ethan's map-icon line + blue arrow through the region map,
  then the in-battle `BattleTutorial` director (+ MAX arrow → field chevron → the ORDER chevron on
  the first tower → the reputation bubble on first kill). See quests.md §Step kinds 2026-07-04.
- Guided by **Ethan Tyler** (combat advisor; Ashlen Rose = economy) via speech-bubble dialogs with
  **OK**: "+ Max to add Scouts" → "deploy where the arrow points" → after a kill,
  *"See how your reputation just increased?"*
- Because it's the frozen triple (§2) with a constant seed and an authored `commands[]`, the
  scripted tutorial raid (or the "you were attacked" replay) plays **frame-identical every run**.

**Cinematic raid intro** ✨ (owner, 2026-07-02): opening a raid plays a short establishing shot —
**letterbox bars** slide in, the camera opens tight on the enemy central (HQ), holds a beat, then
**glides out** to the deploy line as the bars lift; a title caption names the target. During the
shot, **raider figures stand idle at their posts** (the standing-idle stance is cinematic-only —
they are NOT sim fighters and vanish when the shot ends; the defenders in the sim are unchanged).
**Click / Esc skips.** The live raid (deploy card, clock) only arms after the intro ends — the
clock already holds until the first drop, so pacing is unaffected. Render-only: no sim change,
replays identical. *(Planned: advisor speech bubbles over the intro — Ethan Tyler's tutorial
lines (§12) — and animated NPC portraits once the video-loop pipeline lands.)*

**Enemy-base GENERATION** ✨ (owner, 2026-07-02) — `makeRaiderBase(worldSeed)` in `battle.ts`:
a generated base is ONE deterministic artifact — **layout + per-instance drop sets + a rubble
FIELD** (the wasteland reclaims everything: enemy camps sit in the same ruined scatter a player's
camp starts in; ~42 % of free cells carry a debris identity, seeded row-major, never re-rolled).
**The building layout itself is SEEDED** (✨ owner, 2026-07-03 — a respawned camp must be a
genuinely different battlefield, not the old one with new debris): `layoutCamp` drops the HQ in
the jittered middle band, then rejection-samples each satellite with a **one-cell gap** to
everything placed and a two-cell border (deterministic row-major backstop). Axle = HQ + 2 gas
stations + 2 towers; Staging = HQ + 1–2 gas stations (seed decides) + 1 tower.
The field also seeds **THE SKYLINE** — 2×2 ruined-building shells in the outer band (≥ 8.5 cells
from the camp centre), so an enemy camp is walled in by dead high-rises like the home town
(rubble.md §Skyline); battle maps render under a fixed tight fog lens (`RAID_REVEAL` = 12).
This function is the future **backend's world generator**: when PostgreSQL owns world state it
runs server-side at generation time and the whole artifact is stored; clients only render it.
The region map's second site, **Raider Staging** (`makeStagingCamp`), is its own world-seeded camp
— a smaller forward post (**HQ + one fuel dump + one tower** — every raider base HAS an HQ and it
is the central; ✨ owner, 2026-07-03) with a salted rubble field, so the two sites never mirror.
Each map site opens ITS camp (both used to serve Axle's).
v1 rubble semantics: **cosmetic cover** — drawn under the buildings, **blocks squad deployment**
(you can't teleport into a pile — a skyline shell blocks its whole 2×2 footprint), not
attackable/scavengeable mid-raid, no unit-pathing effect
(the sim ignores it entirely, so replays are unaffected). Later: pathing obstacles + mid-raid
scavenging are candidate upgrades once the sim grows obstacle support.

---

## 13. Open questions / tuning

- ✅ **Camp respawn** (owner, 2026-07-03): razing a camp (every structure destroyed) removes it and
  pops a NEW camp of the same kind at the **closest free hex** (home ring excluded), with a fresh
  world-derived seed → a different base. The respawn takes a **fresh name from its kind's pool**
  (rotating by site id) and the razed camp stays on the region map as a dimmed **RAZED ruin marker**
  (last 3 kept) — without both, a respawn one hex over read as "the base never disappeared"
  (owner, 2026-07-03). **Raiders take time to rebuild** (✨ owner, 2026-07-03): the replacement
  camp carries `risesAt = razed + 30 min` (wall-clock, like job timers) and is invisible and
  unraidable until then — with every camp razed, COMBAT warns "the raiders are rebuilding".
  Sites persist in the save (`RaidSiteInfo[]`); ⏳ still to move server-side
  (the SQLite `world_bases` table grows a `sites` companion) when the world becomes shared.
- **Battle length**: the canonical design = **4:00 at levels 13–14 but 5:00 at level 16** —
  the clock scales with matchup. Ours = flat 5:00, which matches the canonical mid-game; the
  open design is the scaling rule (by attacker level? matchup delta? base size), not the constant.
- **Tick rate**: 20 Hz default; 10 Hz halves sim cost at coarser timing.
- ~~**Rep-bound formula**~~ — **CLOSED by decree** (✨ owner, 2026-07-04): bounds are a fixed
  symmetric `−37…+37` always (`DEFAULT_REP_MIN/MAX`); the canonical per-matchup derivation
  (examples `−40…+34`, `−37…+37`) is deliberately left open.
- **Building weights** in `destroyedFraction` (HQ vs. tower vs. economy building).
- **Colonist garrison stats** — exact numbers (below Scout) to add to `units.ts`.
- **Detection range** for auto-acquire (separate from weapon range?).
- **`CARRY_CAP`** (parts one survivor hauls out; v1 = 10) and per-building drop rates — tune with
  the headless balance sweep so raid *profit* (not just win rate) has a real optimum.
- **Tier-2+ balance is open** — building/unit numbers above tier 1
  must be designed. Method: anchor on the tier-1 numbers, propose curves, and iterate with
  the quantitative loop (transcript + sweep) *before* human playtests tune feel.

---

## 14. Build plan (increments)

1. **Replay/playback driver** for `BattleStage` — drive the existing scene from a `commands[]` log
   (no new rendering). *Reuses everything we have.*
2. **Minimal sim** in `@wn/shared` — §8 loop good enough for one scripted raid (move-to-target,
   auto-attack, building HP, rep accrual, loot). Deterministic per §11.
3. **Battle HUD** — top bar (you vs. enemy + 5:00 timer), reputation meter, deploy card
   (`+ Max`, click-to-place), target reticle, per-building HP bars.
4. **Authored Axle's Raiders raid** — fixed snapshot + `commands[]` + Ethan dialogs → wire to the
   tutorial chapter chain.
5. **Defender replay** — same path, opened when "you were attacked while offline."
6. **(Later) Live PvP** — `side:'def'` command stream + matchmaking.

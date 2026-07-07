# AI Attacker Brain — evolved neural commander ✨ OURS

> A small neural network that plays the **attacker** in the deterministic battle sim
> ([combat.md](combat.md)): it decides **when, where, and how many** units to deploy — the human
> player's deploy-card role — and emits the same `BattleCommand`s a person would. Trained **offline
> by neuroevolution** across a *distribution* of bases so it generalises, then shipped as a **plain
> float-weight class** that runs **server-side, deterministically**.
>
> ✨ OURS (successor design, no prior precedent). Builds on the ADR-0001 deterministic
> combat sim and [combat.md](combat.md). Status: **spec** — not yet built.

---

## 1. Goals

1. **Believable raider attacks.** When a player is raided (PvE, or "someone attacked your base while
   you were offline"), the brain generates a real attack → a **command log** the defender watches as
   a replay (combat.md §10). No hand-authoring per base.
2. **Generalises across bases.** One brain competently attacks *any* reasonable base layout, not a
   single memorised one (§7).
3. **Ships tiny + deterministic.** The trained policy is a few hundred floats + a transcendental-free
   forward pass, droppable into `@wn/shared`/server, producing the same result on every machine (§3, §10).
4. **Doubles as a balance tool.** If the brain trivially clears a base config on a fair unit budget,
   that base is undertuned; if it can't, it's overtuned (§9).

Non-goal (for v1): a *defender* brain. Our defender is a passive snapshot, so the brain learns
**offense** only. A symmetric defender AI is a later, harder problem (§11).

---

## 2. Key decisions

| Decision | Choice | Why |
|---|---|---|
| **Granularity** | **One commander policy**, NOT a brain per unit | The strategy lives in *deployment*; unit micro (walk to nearest building, attack, retarget) is already trivial + deterministic. Per-unit RL is multi-agent credit-assignment hell over an interchangeable swarm. |
| **Learning method** | **Neuroevolution** (evolution strategy), not gradient RL (PPO/REINFORCE) | Our sim is deterministic + headless + cheap, and the reward is a clean end-of-episode scalar. ES = "run many attempts, keep the winners" (the TrackMania model). No gradients, replay buffers, or reward shaping. |
| **Reward** | `rep − λ·casualties` (+ small time bonus) | Reputation is already the sim's output (combat.md §9); casualties penalise pyrrhic wins. |
| **Generalisation** | Fitness = **mean over a sampled batch of (base, seed) pairs** | One base → a memorised solver (a baked replay). A distribution → a real raider brain (§7). |
| **Artifact** | A **serialisable `BrainDef` (floats) + `AttackerBrain` class** in `@wn/shared` | Runs server-authoritative *and* in the client preview sim; swap difficulty by swapping the weights file. Training tooling stays offline (never ships). |

---

## 3. The network

A tiny MLP. Genuinely "simple neurons": ~16 inputs → one hidden layer (~16) → ~10 outputs, a few
hundred weights total.

### Determinism-safe forward pass (non-negotiable)
The brain is part of the sim, so it runs on both the client (preview) and the server (authoritative)
and **must** be bit-reproducible (combat.md §11). Therefore the forward pass uses **only IEEE-stable
ops** — `+ − × ÷` and `max`:
- **Activation = `hardtanh`/leaky-ReLU**, never `tanh`/`sigmoid`/`exp` (transcendental → platform drift).
- **Discrete outputs by `argmax` over raw logits**, never `softmax` (no `exp`).
- **Gate = threshold** on a raw output (`> 0`), not a sigmoid probability.
- Weights are `number[]` (f64) — plain JS math, no SIMD/WebGPU paths that could reorder.

### Serialised artifact (droppable server-side)
```ts
// @wn/shared — the trained policy is pure data + a deterministic decode.
export interface BrainDef {
  readonly version: number;         // bump on any I/O or arch change
  readonly inputSize: number;
  readonly hidden: readonly number[]; // hidden layer sizes, e.g. [16]
  readonly outputs: readonly string[];// named output heads (see §5)
  readonly weights: readonly number[];// flat, row-major; length checked against the shape
}

export class AttackerBrain {
  constructor(private readonly def: BrainDef) { /* validate shape */ }
  /** Deterministic. Returns a deploy action, or null to wait this decision tick. */
  decide(obs: BattleObservation): DeployAction | null;
}
```
A "brain" is just a `BrainDef` JSON file (versioned, e.g. `brains/raider-v3.json`). Difficulty tiers =
different brain files. No training dependency ships.

---

## 4. Observation — inputs

A fixed-size, normalised `BattleObservation` built from sim state each **decision tick** (every ~0.5s
= 10 sim ticks). Fixed size so the net's input layer is constant regardless of base.

Global features (all normalised to ~[0,1] or [-1,1]):
- `timeLeft` (fraction of the 5:00 clock remaining)
- `poolLeft` (undeployed units / starting pool)
- `unitsOnField` (alive attackers / starting pool)
- `rep` (current reputation mapped into [-1,1] via the matchup bounds)
- `buildingsAlive`, `towersAlive` (fractions of initial)

Per **deploy-zone** features — a fixed ring of **K candidate deploy points** (e.g. 8 around the base
perimeter). For each zone:
- distance to the nearest alive building (normalised)
- `towerCovered` (0/1 — is the zone inside a tower's range?)
- HP% of the nearest alive building to that zone

→ `inputSize = 6 + K·3` (e.g. 8 zones → 30 inputs; trim K to taste for "simple"). Deploy *location*
is thus a **discrete choice over K zones**, keeping the action space tiny.

---

## 5. Action — outputs

Output heads (raw logits; decoded deterministically per §3):
- **`gate`** (1) — deploy now, or wait? Act only if `gate > 0`.
- **`zone`** (K) — **argmax** picks one of the K deploy points.
- **`count`** (1) — clamped to `[1, poolLeft]` via `round(clamp(count) · poolLeft)`.
- *(future)* **`unitType`** (U) — argmax over unit categories, once the roster is more than Scouts.

Decoded into the existing command schema (combat.md §6) and appended to the log:
```ts
type DeployAction = { zone: number; count: number /*, unitType later */ };
// → { tick, side:'atk', unitIds:[…count…], gx, gy }  (gx,gy = zone K's tile)
```
**A brain-driven battle produces an ordinary command log** — identical shape to a human's, so it's
replayable, hashable, and server-verifiable with zero special-casing.

---

## 6. Fitness

Per episode (one full deterministic battle):
```
fitness = rep − λ_cas · casualties + λ_time · timeBonusIfWon
```
- `rep` from combat.md §9 (bounded per matchup).
- `casualties` = attackers lost (permanent). `λ_cas` small (~0.3) so a win with losses still beats a loss.
- optional `timeBonusIfWon` rewards fast clears.

Because the sim is deterministic, fitness for a given (brain, base, seed) is **exact** — no averaging
over stochastic rollouts is needed *for a single scenario*. Averaging is only for **generalisation**
across scenarios (§7).

---

## 7. Generalisation — train on a distribution

The whole point (goal 2). Overfitting to one base yields a solver, not a brain.

- **Procedural base generator** produces `BattleBase` snapshots (combat.md §2) by sampling within
  ranges: #buildings, #towers + placement, layout archetype (clustered / spread / walled), building
  HP, tower stats. Seeded, so a base is reproducible from an id.
- **Training fitness = mean fitness over a sampled batch** of B bases × a few seeds each, re-sampled
  (or curriculum-scheduled) across generations so the brain can't memorise.
- **Held-out validation set** of bases the brain never trains on → measures true generalisation.
  Report train vs. val fitness; a big gap = overfit (shrink the net / widen the distribution).
- **Difficulty tiers** = different base distributions and/or unit budgets → different brain files
  (`raider-easy`, `raider-veteran`, …). Same architecture, different weights.

---

## 8. Training harness (offline — never ships)

A Node script over the headless `@wn/shared` sim. Simple `(μ+λ)` ES (upgrade to CMA-ES if needed):

```
init θ = small random weights
for generation in 1..G:
  sample a batch of scenarios {(baseᵢ, seedᵢ)}          // fresh each gen → forces generalisation
  children = [ θ + σ·N(0,1) for _ in 1..λ ]              // Gaussian weight perturbations
  for each child: fitness = mean over batch of runEpisode(child, base, seed)
  θ, elites = top-μ children by fitness                  // rank-based selection
  σ *= decay                                             // anneal exploration
  log train fitness + validation fitness
export best θ → brains/raider-vN.json (versioned)
```

Suggested starting knobs (tune): population `λ≈64`, elites `μ≈8`, `σ₀≈0.1`, batch `B≈16` bases,
`G≈300` generations. Each episode is a sub-second headless sim, so a generation is thousands of
battles in seconds — the green-swarm regime.

- **No `Math.random` inside the sim** (combat.md §11); RNG lives only in the *trainer* (perturbations,
  scenario sampling) and is itself seeded for reproducible training runs.
- **Result-hash check**: periodically re-run a scenario and assert the sim hash matches, to catch
  determinism drift early.

---

## 9. Integration

The sim's attacker input can come from three interchangeable drivers, all producing/consuming the
same command log:

| Driver | Use |
|---|---|
| **Human** (deploy card) | live raid you play |
| **Replay** (stored log) | watch a past raid (combat.md §10) |
| **Brain** (`AttackerBrain`) | AI raids: PvE bots, "you were attacked" replays, balance runs |

- **Server-authoritative:** to generate a raid on a player's base, the server instantiates the tier's
  `AttackerBrain`, runs the deterministic sim over the defender snapshot, and **stores the resulting
  command log + result hash** — that's the replay the defender later watches. Cheat-proof by
  construction (same triple → same result, combat.md §2).
- **Balance harness:** run the brain against a proposed base config; its fitness/clear-rate is a
  direct tuning signal for building HP, tower stats, unit budgets.

---

## 10. Determinism guardrails (inherits combat.md §11)

The brain is sim code, so **all** of combat.md §11 applies, plus:
- **Transcendental-free forward pass** (§3) — hardtanh + argmax + threshold only.
- **Fixed decision cadence** — every N ticks, tick-aligned (never wall-clock).
- **Weights are data, not code** — versioned `BrainDef`; `version` bump invalidates cached replays
  generated by an older brain.
- **Trainer RNG is external** to the sim and never leaks into inference.

---

## 11. Open questions / future

- **Per-unit micro (hierarchical).** If "focus the tower vs. the wall" ever matters, add a *tiny
  shared* per-unit target-selection net *under* the commander — but only if commander-level proves
  insufficient. 90% of the value is the commander.
- **Defender brain / self-play.** Once defenders can act (garrison sorties, ability timing), co-evolve
  attacker vs. defender. Much harder; deferred.
- **Online adaptation.** Ship static brains first; per-player adaptive difficulty is a later idea.
- **Unit composition.** The `unitType` head only matters once the roster grows past Scouts
  ([units.ts](../../shared/src/game/units.ts)).
- **Reward shaping.** If pure end-rep is too sparse to learn from, add dense shaping (damage dealt per
  tick) — but try sparse first; ES tolerates sparse rewards well.

---

## 12. Build plan (increments)

1. **Headless episode runner** — drive the `@wn/shared` sim from a policy function, return
   `{rep, casualties, hash}`. Prove we can run thousands/sec. (Foundational; also useful for balance.)
2. **`BattleObservation` + action decoder** — feature extraction (§4) and command emission (§5),
   deterministic.
3. **`AttackerBrain` + `BrainDef`** — the float-weight class + transcendental-free forward pass (§3).
4. **Procedural base generator** — the training/validation distribution (§7).
5. **ES trainer** — the offline loop (§8); output a versioned brain JSON.
6. **Server wiring** — generate raids from a brain, store the command log + hash as the replay (§9).

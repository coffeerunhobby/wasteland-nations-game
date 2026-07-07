# Persistence (client save/load)

*(Slice-local. The authoritative model is server-side `@wn/shared` — see
[`game-state.md`](game-state.md). This doc covers the **client's** localStorage save used by the
single-player engine slice.)*

## What's saved

The engine serialises the whole camp to `localStorage` under the key **`wn:layout:v1`**
(`STORAGE_KEY` in [`IsoStage.ts`](../../client/src/engine/IsoStage.ts)). The blob holds:

- `objects` — every world sprite (well, buildings, rubble field, the wrecked car). Buildings carry
  `tier`, `health`, `built`, and an in-flight `work` job (build/repair/scavenge).
- `roads` — cell keys (auto-tiled at render time; no stored orientation).
- `resources`, `xp`, `levelSeen` (highest badge acknowledged on the LEVEL UP screen — a level
  crossed but never acknowledged re-raises the screen on the next boot), `colonists`, `fighters` —
  the economy + population.
- `chapterIndex`, `questIndex`, `stepIndex` — campaign script progress.

Jobs are **wall-clock timed**, so a job persisted mid-flight keeps elapsing while the tab is closed
and resumes correctly on load. `save()` is called after every mutating action.

## Load contract

On boot: `if (!this.load()) this.loadDemo()`.

- `load()` restores the blob and returns `true` → the saved camp is used as-is.
- `loadDemo()` runs only when there's **no** save (or `load()` rejects it) → it replays the opening
  script from step 0, which **places the Tier-0 OASIS well** and then scatters the rubble field.

The crucial asymmetry: **the well (and any scripted `place`) is created exactly once, by the script
at its step.** On a *load*, `runScript()` resumes at the saved `stepIndex` and only refreshes the
arrow/tracker/dialog — **it does not replay earlier `place` steps.** So after a load, a scripted
object exists *only if it was already in the saved `objects`*.

## 🐞 Documented bug — "the central well disappeared" (2026-06-28)

**Symptom:** the map loaded full of rubble but with **no OASIS well** in the centre, and the
"Repair the Well" quest was un-completable.

**Cause:** world objects and campaign progress are **two independent persisted facts that can drift
apart.** A save written by an earlier build had `stepIndex: 3` (already past the well's `place` step)
but **no well in `objects`**. On every subsequent load, `runScript()` resumed at step 3, never
replayed the `place`, and `save()` re-persisted the gap — so the camp was wellless **forever**.
`load()` trusted the blob unconditionally (its own comment said *"don't re-seed"*).

This is the general failure mode: **trusting partially-valid persisted state across code changes.**
A long dev session mutates the schema/seed logic; old saves survive in the browser and lock in a
state the current code never produces.

**Fix / invariant (in `load()`):** the OASIS well is unique and never legitimately absent, so it's a
load-time **invariant**. If a loaded save has no `well` object, `load()` logs a warning and returns
`false` → init falls back to `loadDemo()` and re-seeds a valid camp. The next `save()` overwrites the
poisoned blob.

## Rules for the future

1. **Validate critical invariants on load; fall back to a clean seed when they fail.** Never half-load
   a save you can prove is inconsistent (missing the well, a tier out of range, a job with no owner…).
2. **Version the save key.** It already carries `v1`. **Bump it** (`v2`, …) whenever a change makes
   old blobs incompatible — that discards stale saves instead of silently mis-loading them. Add a
   migration only if preserving old saves is worth it (in the slice, re-seeding is fine).
3. **Treat scripted `place` as authored-once.** Anything the script drops is derivable from
   campaign progress, not from object presence — so either keep it in `objects` *and* guard it as an
   invariant, or re-derive it on load. Don't assume "the step ran, so the object is there."

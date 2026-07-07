# Quests — chapters, quests, steps

Status: Draft. The campaign is a hierarchy (`CAMPAIGN` in `client/src/engine/quests.ts`):

```
Chapter ("Establishing a Colony")
  └─ Quest ("Repair the Well")  — title, description, reward {xp, resources}
       └─ Steps  — the quest's sub-tasks (the step-by-step the player walks through)
```

A quest is **completed by walking its ordered steps**; when the last step is done the quest's
**reward** is granted and the next quest begins. When a chapter's quests are all done, the next
chapter begins. The director tracks `chapterIndex / questIndex / stepIndex`.

## Step kinds (a quest's sub-tasks)

| kind | blocks? | effect |
|---|---|---|
| `place` | no | drop a building (e.g. the starting Tier-0 well). Idempotent. |
| `roads` | no | lay a 1-cell cobblestone ring around a building's footprint (`around: type`). Idempotent — skips occupied/out-of-bounds/existing-road cells. Used to ring the well once it's repaired. |
| `dialog` | yes (OK) | advisor speech bubble. A dialog-only quest = a beat the player acknowledges (used for mechanics not built yet, e.g. combat). |
| `arrow` | no | show the bouncing guide arrow over a target; stays until `hideArrow`. |
| `hideArrow` | no | remove the guide arrow. |
| `await` | yes (trigger) | show the objective and wait for a game condition (`wellRepaired` / `built {type}`). |

Instant steps auto-advance; the director stops on the next blocker (`dialog`/`await`). The guide
arrow is **derived** from the current quest's steps so it restores on reload.

## Chapter 1 — Establishing a Colony

Repair the Well (XP 40 + 55 each) · Build a Stone Tower · Defend the Well\* · Attack Axle's Raiders\*
· Build a Town Hall · Scavenge Rubble\* · Build a Farm · Build a House (XP 100 + …).
*(\* combat/salvage quests are dialog-only placeholders until those systems exist — they keep the
chain flowing and appear in the journal.)*

## UI

- **Tracker** (top-left): current chapter + active quest objective + reward + a **Quest Journal ▸**
  button.
- **Quest Journal** (book modal): the chapter's quests as a checklist — ✓ done · ▸ active · 🔒 locked
  (shown as `???`), a progress bar, and the selected quest's description + reward on the right page.
- **Advisor dialog**: white bubble + portrait + `.wn-button` OK (see the dialog styling).
- **Guide arrow**: bobbing blue chevron over the target, in world space.

## State

`chapterIndex / questIndex / stepIndex`, **XP**, and resources persist with the layout and resume on
reload. **Reset** restarts the campaign from the start (re-places the well); **Clear** empties the grid
and skips the campaign. Runs client-side for the slice; can move to `@wn/shared` + server later.
Fresh-account seed is in [game-state.md](game-state.md).

## Step kinds added 2026-07-04 — the guided attack

- `uiArrow { selector }` / `hideUiArrow` — (instant) the DOM guide arrow at a `data-guide` hook.
  Visibility is DERIVED from walked steps (reload-safe). A comma-list selector guides across
  screens — `GuideArrow` picks the LAST present match (later DOM ≈ on top), so
  `[data-guide="attack-axle"], [data-guide="map-globe"]` sits on the globe until the map opens,
  then jumps to the camp card.
- `attackBattle { objective }` — (blocks) waits for the player to raid Axle's camp and **WIN**;
  a loss or bail leaves the quest waiting. Completion via `finishAttackStep(result)` on raid
  close (no spoils here — the raid's own close path banks them).
- **In-battle guidance is NOT quest steps** — it's the `BattleTutorial` DIRECTOR
  (`client/src/engine/BattleTutorial.ts`): a self-contained script (Ethan's reference lines,
  the + MAX arrow, the field chevron for the deploy, the chevron jump to the first tower for
  the ORDER click, the reputation bubble on first kill). The main classes carry only thin hooks:
  `BattleStage.onTutorial` (staged/deployed/ordered/kill) + `guideAt/hideGuide` +
  `suggestDeploy/suggestTarget`; `BattleScreen` renders whatever bubble/arrow the director
  exposes. Delete the director and the game is untouched (owner, 2026-07-04).

## Chapter 1 roster (journal reference, 2026-07-04)

The canonical chapter-1 journal shows, in order: Repair the Well · Build a Stone Tower · Defend
The Well · Attack Axle's Raiders · **Build a Town Hall · Scavenge Rubble** · Build a Farm · Build a
House · **Build an Auxiliary Well** · then THREE locked "?" quests. At 8 done it reads **66%** →
the chapter has **12 quests**; two of the three are known: **Build a Martial
Hall** (✅ implemented 2026-07-04 — the 4×4 barracks art landed, T1+T2) and **Attack Raider Staging**
(✅ implemented, site-targeted). One remains unknown. **Chapter endings**: a CHAPTER
COMPLETE screen — art + subtitle + the chapter reward (**100·100·100 + 10 gold** for ch1; one of
gold's three faucets, with level-ups + real money — [progression.md](progression.md)) — then the
NEW CHAPTER intro (⏳ screen pending) and
chapter 2 opens with the Radio Transmitter quest (implemented) and introduces the third
advisor **Ivan Karloffski** (research intro — ⏳ needs his portrait pipeline). Ours has all
eleven known quests; the Auxiliary Well quest doubles as the completion-parts tutorial (2 Car
Batteries).
**Deliberate deviation:** we order Scavenge BEFORE Town Hall — scavenging clears the room the hall
is built on (a mechanical fusion the canonical design lacked). Locked quests render as "???" like the
canonical design.


# Survivors & Jobs

Status: Draft. The colonists who live in and work the settlement. Grounds DESIGN pillar 2
("survivors are people, not unit counts") on a simple, shippable population + labour model.

## Population (the labour pool)

- **Population = total housing capacity** provided by buildings (the OASIS well + dwellings; the
  Town Hall provides **no** housing — ✨ owner, 2026-07-04).
  Housing is per-building, per-tier data in the catalog (`@wn/shared`), so client and server agree.
  *(Later: food/water cap population below housing — deferred until the economy lands.)*
- Colonists are a **labour pool**, not just a headcount: each is either **idle** or **assigned to a
  job**. `free = population − assigned`.
- Starting values (✨ OURS, tuned for the slice): Town Hall houses **5**, each Simple Dwelling **5**.
  Other buildings house 0 for now (a future tier of the well/dwelling may raise it).

## Survivors on screen (✨ OURS)

Only the colonists who have business outside are rendered — the rest are "home" in the oasis:
- **At most 5 wander outside at once** (`IDLE_MAX` in `Survivors`); the idle pool target is
  `min(5, population − workers)`. So a 25-colonist camp shows ~5 strollers, not 25.
- **Idle wander = stick to the roads:** an idle colonist picks a nearby **road** cell (falling back to
  open dirt if no roads) and walks there via the pathfinder, pauses, repeats.
- They spawn at and wander around the **oasis doorstep** — the nearest walkable cell to the
  town-hall/well centre (`homeCell`).

## Movement — roads, not through walls (✨ OURS)

All colonist movement runs through a **4-direction A\*** (`IsoStage.findPath`) over walkable cells
(in bounds, not a building/rubble footprint). **Roads cost 4× less**, so paths hug the roads, and
because the unit follows the cell-by-cell waypoints it **never cuts through buildings or rubble**.

## Jobs — exit the oasis, work, return

A **job** occupies *K* colonists while a building is built/repaired/scavenged. When it starts, *K*
colonists **leave the oasis** (spawned at `homeCell`, capped at the free population), path along the
roads to work cells around the footprint, and wait there. On **collect** the job finalizes and the
workers **walk home and despawn**. So a 20-worker build empties the oasis to the site, then refills it.
The HUD still tracks **free / total**; the *visible* count is the 5 wanderers plus whoever's on a job.

### Worker gate — NEED MORE COLONISTS (✨ OURS)

Every worker-consuming action funnels through one engine chokepoint, `requireIdle(need)`: if fewer
than `need` colonists are **free** (`idleColonists() = population − fighters − colonists reserved by
running jobs`), the action is refused and a blocking **warning modal** (`onWarn`) is shown — title
*NEED MORE COLONISTS*, the `have / need` worker count, and a tip to build more food/water/shelter.
It renders with the shared window frame (`.wn-window`) + primary button (`.wn-button`). Wired into
**build** (`BUILD_COLONISTS` = 1), **restore/repair** (`REPAIR_COLONISTS` = 5), and **scavenge**
(per-rubble cost, **floored at `MIN_SCAVENGE_COLONISTS` = 5** — no pile clears with fewer than a
5-strong crew; bigger landmarks cost more); any future action (move, recycle, tier-up upgrade)
gates with the same one-liner.

### Controls — back to the cursor (✨ OURS)

**Right-click** or **Escape** returns to the plain *select* cursor — cancelling an active build tool
and closing any open info/scavenge popup (`deselect()`); the OS context menu is suppressed on the
canvas.

### Timing is wall-clock and authoritative (✨ OURS)

A job is timed by **timestamps, not accumulated frame time**. Each building under work carries a
`work = { kind, start, end, need }` record (epoch ms). Progress is `(now − start) / (end − start)`
and the job is **done when `now ≥ end`** — read fresh from the clock every frame. This gives three
properties we want:

- **Hack-resistant** — the duration is `end − start`, set when work begins. A client can't speed a
  build up by spinning the render loop or tampering with a per-frame counter. When the server lands
  it **owns** `start`/`end`; the client only renders the bar from them.
- **Frame-rate independent** — a throttled or backgrounded tab still finishes on schedule; the bar
  reflects true elapsed time rather than how many frames were drawn.
- **Resumes across reloads** — `work` persists with the layout. On load, a job whose `end` has
  already passed completes immediately (lazy-time); one still running re-attaches its workers and
  keeps the initial `end`. (This is the same lazy-timestamp model ADR-0001 uses for offline sim.)

The walking colonists are **cosmetic** — the clock runs from the moment work begins, independent of
when each survivor arrives.

### Job kinds

- **Construction** — ✅ **implemented.** Placing a building opens a *ghosted site* (alpha 0.45),
  reserves 1 colonist, dispatches a survivor beside the footprint, and on completion the building
  goes solid. Duration scales with footprint (`buildMs(n) = (1.5 + n·1.2)·1000`). Deleting a site
  mid-build cancels the job and frees the colonist.
- **Repair** — ✅ **implemented.** A tier-0 ruin (the starting OASIS well) is repaired by a crew of
  **5 colonists** over `REPAIR_MS` (8 s); on completion it promotes to tier 1 at full health and the
  quest trigger `wellRepaired` fires. Starting a repair **deselects** the building and **glides the
  camera in** (zoom → 1.0) to frame the crew at work.
- **Rubble clearing** — planned; grounded in the reference data (rubble costs *N colonists × time*);
  clearing yields salvage when the economy lands.

## Identity (later)

Per pillar 2, survivors gain **name · profession · skills · personality** and become individuals you
remember; loss matters. The slice starts with counts + wandering bodies; identity layers on top.

## Implementation

- `@wn/shared` `catalog.ts`: `housing` per tier + `buildingHousing(type, tier)`; population is the
  sum over placed buildings.
- Client `Survivors.ts`: owns the survivor pool, the wander AI, and (increment 2) the job queue;
  ticked each frame. The HUD shows **Colonists: free / total**.

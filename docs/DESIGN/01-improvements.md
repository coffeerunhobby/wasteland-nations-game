# Wasteland Nations — Design Pillars

> The mechanics that make this game distinct. Each pillar states the idea and the open
> questions it raises.

---

## Design pillars

1. **Survivors are people, not unit counts.** You remember names, not "Unit #14."
2. **Everything is salvaged, nothing is abstract.** Resources come from *objects* you tear apart.
3. **Vehicles and logistics are central**, not flavor.
4. **The world lives without you** — factions, roads, and trade change between sessions.
5. **Every settlement looks different** because you physically build it, not pick a level.

---

## 1. Dynamic world

A **stateful, reactive** world instead of a static backdrop.

- NPC factions expand and contend for territory over real time.
- Roads degrade and become unsafe; trade routes must be protected or rerouted.
- Settlements (NPC and player) **trade** with each other.
- Resources **deplete** locally, forcing expansion and migration.
- Weather changes gameplay (storms, heat, irradiated fronts).

**Open design questions:** server tick model, how much changes while offline, how to keep a
living world readable to a returning player.

---

## 2. Every survivor has a story

Population is squads of workers/soldiers, but each colonist can become an individual.

Each survivor has: **Name · Age · Profession · Skills · Personality · Injuries · Relationships.**

- Skills gate which jobs/vehicles they're good at.
- Injuries and relationships create emergent stories and stakes (a wounded mechanic, two
  survivors who won't work together).
- Loss *matters* — a dead survivor is a person you knew, not a respawn.

**Tension to manage:** individuality vs. the genre's need to scale to hundreds of units.
Likely answer: named, storied **leaders/specialists** layered over anonymous rank-and-file.

---

## 3. Vehicles become central

A buildable fleet drives the mid-game economy.

Buildable fleet — **motorcycles, pickups, buses, armored trucks, cranes, harvesters, fuel
tankers** — each with **cargo, armor, fuel consumption, repair cost, and modular upgrades.**

- Fuel is a real logistics constraint — a new layer that must be made *fun*, not just friction.
- Vehicles tie salvage → production → combat → logistics into one loop.

---

## 4. Modular construction

**Physical expansion** instead of abstract "levels" — rather than "Level 5 Workshop," you bolt
on parts.

A workshop grows by adding: **Garage · Forge · Machine Shop · Warehouse · Power Line ·
Loading Dock.** Every settlement ends up physically unique.

**Open design questions:** grid vs. free placement, how adjacency bonuses work, upgrade pacing.

---

## 5. Salvage system — the centerpiece

Salvage is **the** core resource model, not a side mechanic.

**Nothing is crafted from abstract resources. Everything comes from objects.**

```
Burned Bus
  ↓ disassemble
Engine · Steel · Glass · Wiring · Seats · Fuel Tank
  ↓ recombine
New Vehicles · Generators · Turrets · Buildings
```

A concrete object→parts→product chain instead of abstract resource counters. It fits the
post-apocalyptic fantasy and makes the world's debris meaningful. Destroyed enemy buildings drop
parts in combat; a parts inventory (car battery, rope, energy cell, water filter, wood plank,
sheet metal) feeds upgrades, with a friend **request-parts** wishlist.

**Open design questions:** how many part types before it's overwhelming; whether a simplified
abstract layer survives underneath; inventory/storage UI at scale.

---

## "Nations" — the title's promise

The name implies more than a base-builder. A player seeing *Wasteland Nations* expects:
build settlements into cities; form a **nation**, not just a base; diplomacy, trade, and
alliances; a large persistent map; scavenging and industry; vehicles and logistics; PvP and
territorial expansion; **multiple ideologies or governments** (democracies, tribes,
city-states, raider clans).

Track it as a north star, but stage it — the salvage + survivor + settlement loop must be fun
before nation-scale diplomacy matters.

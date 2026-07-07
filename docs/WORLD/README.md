# WORLD — specs

Map, territories, factions, weather, and the dynamic living world (DESIGN pillar 1).

**Status:** scaffolding.

Working assumptions:
- **Two map layers** — a strategic **territory overworld** (camp-as-node on a large desert map)
  and a **local target-select** view of attackable player/raider camps with level / power /
  difficulty. Plus NPC raider camps.

Planned: `map-model.md` (node/territory vs. continuous — note ADR defers PostGIS until spatial
queries hurt), `factions.md`, `weather.md`, `dynamic-world.md` (expanding NPC factions, unsafe
roads, trade, resource depletion).

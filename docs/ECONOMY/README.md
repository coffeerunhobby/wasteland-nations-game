# ECONOMY — specs

Resources, costs, production rates, caps, and balance.

**Status:** scaffolding.

Working assumptions for the resource model:
- Abstract resource tiers (e.g. **biological / mechanical / mineral**) plus water and food, with
  a premium **gold** currency and **no energy gate**.
- Salvage sits on top: objects → parts → products (see [DESIGN pillar 5](../DESIGN/01-improvements.md)).
- Building costs and caps scale per chapter/tier; rubble-clearing costs colonists × time.

Planned: `resources.md` (does the game keep abstract resources under the salvage layer, or go
parts-only? — open question), `costs-and-caps.md`, `production-and-logistics.md` (the
Factorio-style "logistics produce resources" pillar).

# shared — TypeScript rules library (the `packages/core` of ADR-0001)

The **single source of game logic**, imported **identically** by `/client` and `/server`.
Combat math, building/upgrade costs, production formulas, crafting/salvage recipes, resource
rules — written **once** here so the two sides can never disagree (and so PvP is
server-authoritative without duplicated formulas).

**Hard constraint (ADR-0001):** the combat simulation in here must be **deterministic** — fixed
timestep, seeded RNG, no wall-clock, no nondeterministic iteration — so the server can simulate a
battle and the client can replay it identically.

Empty until the vertical slice begins. Specs it implements live in
[../docs/MECHANICS](../docs/MECHANICS) and [../docs/ECONOMY](../docs/ECONOMY). Architecture:
[../docs/ADR/0001-tech-stack-and-architecture.md](../docs/ADR/0001-tech-stack-and-architecture.md).

# server — Node + Fastify (TypeScript)

Server-authoritative simulation backend. Modular services (auth, economy, buildings, survivors,
vehicles, convoys, combat, map, research, social). PostgreSQL for state; Redis + BullMQ for the
job scheduler.

**Core model (ADR-0001):** the server **owns time** via **lazy, timestamp-based evaluation**
(compute continuous state on read from `last_updated` + rates) plus **scheduled jobs** for
discrete future events (convoy arrival, raid lands, shield expiry). It does **not** tick every
base. Combat is resolved by a **deterministic simulation** (shared with the client via
[../shared](../shared)) that returns an authoritative result + replay.

Implements specs in [../docs](../docs); imports all game rules from [../shared](../shared).
Empty until the vertical slice begins.

# Wasteland Nations — Documentation (Source of Truth)

**`/docs` is the single source of truth for this project.** Code in `/client`, `/server`, and
`/shared` **implements what is specified here** — it does not invent mechanics, formulas, or
content on the fly. If an implementation needs a rule that isn't written down, the rule goes
into a doc *first*, then gets built. This keeps the project coherent across years and
contributors.

> Working rule for any contributor:
> **No mechanic in code without a spec in `/docs`.** If you find yourself inventing, stop and
> write the spec (or an open question) first.

## Layout

```
docs/
  README.md                ← you are here (the contract + index)
  DESIGN/                  ← the vision & forward specs
    01-improvements.md       the design pillars
    02-open-questions.md     design questions + name/legal
  ADR/                     ← architecture decision records
    0001-tech-stack-and-architecture.md
  ECONOMY/                 ← specs: resources, costs, production, balance
  MECHANICS/               ← specs: salvage, building, combat, vehicles, survivors
  WORLD/                   ← specs: map, territories, factions, weather
  LORE/                    ← setting, fiction, names, characters
../client                 ← React + PixiJS (TypeScript)   [implements docs]
../server                 ← Node + Fastify (TypeScript)   [implements docs]
../shared                 ← shared rules library (TypeScript)  [the `packages/core` of ADR-0001]
../assets                 ← raw media (screenshots, video, art reference) — local only
```

## Status of the topic folders

`DESIGN/` and `ADR/` hold real content today. `ECONOMY/`, `MECHANICS/`, `WORLD/`, and `LORE/`
are **scaffolding** — each has a README describing what belongs there. We fill them as we design
each system (salvage is first; see [ADR-0001](ADR/0001-tech-stack-and-architecture.md) →
vertical slice).

## Spec doc conventions

- Start each spec with a status line: `Status: Draft | Approved | Implemented`.
- Numbers are normative once `Approved`; the code uses them via `/shared`, never re-derives them.

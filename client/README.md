# client — React + PixiJS (TypeScript)

The browser client. **React owns the UI** (Store, inventory, research, quest journal, chat, HUD —
the game is ~90% interface); **PixiJS owns the world** (map, units, buildings, the battle arena).

**Footgun to respect (ADR-0001):** keep them decoupled — the Pixi canvas is **one** React
component; React and Pixi communicate through the shared store (Zustand) / an event bus; React
must **never** re-render on the game tick.

**Isometric rendering contract:** [../docs/MECHANICS/isometric-rendering.md](../docs/MECHANICS/isometric-rendering.md)
— projection math, sprite anchor (`canvasH − N*32`), back-to-front depth sort (`gx+gy`), N×N
footprints, and tall-sprite handling. The sprite-side mirror is the GLOBAL ART SPEC in
[../requests/TODO.md](../requests/TODO.md).

Implements specs in [../docs](../docs); imports all game rules from [../shared](../shared).
Empty until the vertical slice begins.

# Project Folder Structure & the Needed/Stale Rule

**Status:** canonical. Read this **before any "delete stale files" cleanup** — it defines what is
safe to touch. The structure is enforced by `.gitignore`, not by hope.

## The one rule

> **Git-tracked = NEEDED.** It ships, or it's source code. **Never delete a tracked file in a cleanup
> pass without explicit review.**
> **Gitignored = LOCAL working/reference.** This is the *only* zone a cleanup may operate in.

Check any path with `git check-ignore <path>`: a hit means it's a local-only file (cleanup zone);
no hit means it's tracked (hands off).

The gitignored local zones are: **`assets/`**, **`requests/`**, **`docs/research/`** (plus the
usual `node_modules/`, `dist/`, `.env`). Everything else is tracked and ships.

## Canonical layout (tracked — the actual project)

```
client/
  public/                 ← static files Vite serves verbatim at runtime
    sprites/{buildings,decals,icons,terrain,units}/   ← THE runtime sprite home (single source of truth)
    ui/                   ← runtime UI art (frames, buttons, icons)
    portraits/            ← runtime advisor portraits
  src/
    engine/               ← PixiJS render + sim engine
    ui/                   ← React components
shared/src/{game,…}       ← @wn/shared rules library (imported by client AND server)
server/src/               ← Fastify server
tools/                    ← offline tooling (tilebaker, unit-spritepacker) — NOT shipped to the browser
deploy/                   ← Dockerfile, Caddyfile, redeploy.sh
docs/                     ← specs & decisions (source of truth for mechanics)
  ADR/ ARCHITECTURE/ DESIGN/ ECONOMY/ LORE/ MECHANICS/ OPS/ WORLD/
(root)                    ← package.json, pnpm-workspace.yaml, tsconfig.base.json,
                            docker-compose*.yml, README, CHANGELOG
```

## Sprites have ONE home

- **`client/public/sprites/` is canonical.** The engine loads sprites at runtime via
  `Assets.load('/sprites/…')`, which Vite resolves from `client/public`. **If a sprite isn't here, the
  game cannot see it.**
- **There is no second sprite library.** Any `assets/sprites/` is just junk-drawer clutter — *not*
  authoritative, never a master. Workflow: the **final runtime PNG goes to `client/public/sprites/`**;
  its hi-res source/master/`.blend` lives loose in `assets/` (local only).

## The gitignored local zones (working / reference — never published)

- **`masters/` — the curated masters mirror (2026-07-04).** Mirrors `client/public`'s folder
  structure; each entry is the **hi-res master** of the same-named runtime file, renamed to the
  runtime stem. `masters/INDEX.md` maps every runtime file to its master (or flags it master-less);
  `masters/FITS.md` records the frozen fit recipes (master → shipped sprite, one resample).
  When a sprite needs a refit, work FROM the master here — never rescale the installed PNG.
- **`assets/` — the junk drawer.** Research, reference media (video/screenshots/art-reference),
  art masters, source PSDs/`.blend`s, scratch. **Deliberately unstructured; clutter is expected and
  fine.** It is nobody's source of truth — losing it loses convenience, not the game.
- **`requests/` — the art-handoff working area.** `TODO.md` (the art-request queue) +
  `source-resources/` (cuts, Mixamo FBXs, unit atlas-bases). Local only.
- **`docs/research/` — the design-research record.** Local only.

## For a cleanup agent (or future me)

1. `git check-ignore` first. **Tracked files are off-limits** in a stale-file sweep.
2. Operate only inside `assets/` and `requests/`.
3. Even there, **do not delete** `.blend`s, Mixamo FBXs, source masters, or anything under
   `source-resources/` without a human OK — they're slow to regenerate. Empty dirs and obvious trash
   (`assets/trash/`) are fine.
4. When unsure, **list it for review — don't delete.**

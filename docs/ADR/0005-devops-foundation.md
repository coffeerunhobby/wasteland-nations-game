# ADR-0005: DevOps Foundation — CI, Registry, Branch Policy, Licensing

**Status:** Accepted (partially implemented)
**Date:** 2026-07-07
**Deciders:** the maintainer
**Related:** [ADR-0001](0001-tech-stack-and-architecture.md), [ADR-0002](0002-local-dev-and-containerization.md), [ADR-0004](0004-accounts-and-authentication.md)

---

## Context

The project deploys to a single closet box (dev env → example.com) with images built **on the box**.
There was no CI, no published images, no branch protection, no license, and the repo is private with
`dev` as the default branch. We want a proper foundation — automated checks, registry images, a
protected release branch — and to be **ready to open-source** later without a scramble.

## Decision

### Continuous integration — GitHub Actions
`.github/workflows/ci.yml`: on push/PR to `dev` + `main`, run **typecheck → build → test** across the
workspace. **pnpm 9** (matches the v9 lockfile; frozen install, build scripts run cleanly), Node 24,
least-privilege `contents: read`. This is the required check for the release branch.

### Container registry — GitHub Container Registry (ghcr.io), not Docker Hub
`.github/workflows/publish-images.yml` builds `wn-server` + `wn-web` from the deploy Dockerfiles and
pushes to `ghcr.io/<owner>/…` on **main + `v*` tags + manual dispatch**. Chosen over Docker Hub because:
- Auth uses the built-in `GITHUB_TOKEN` — **no account or secret to manage**.
- Package visibility tracks the repo (private now → public automatically when the repo opens).

Images are the foundation for **pull-based deploys**; the dev box still builds locally for now (the
dev env is fast-moving and image publishing is scoped to releases to save Actions minutes).

### Branch policy
- **`dev`** — integration / active branch, deploys to the dev env. Default branch.
- **`main`** — release / prod. To be protected: require the CI check green + PR flow, no force-push or
  deletion, linear history.
- **BLOCKED (2026-07-07):** GitHub gates branch protection **and** rulesets behind **GitHub Pro for
  private repos** (HTTP 403). So `main` protection is **deferred** — it becomes free the moment the repo
  is public (our direction anyway), or is unlocked now with a Pro subscription. The ruleset payload is
  drafted and ready to apply either way. Until then, `main` is PR-only by convention; CI still runs on it.

### Licensing — AGPL-3.0-or-later
`LICENSE` = GNU Affero GPL v3; SPDX `license` field set on every package. AGPL (network copyleft) is
chosen over plain GPLv3 so a competitor can't run a **closed hosted fork** of the server — network
users must be offered the source. See the license discussion in the project history.

### npm packages — deferred
All packages are `private: true` and internal to the monorepo. No external publish until something
outside the repo needs `@wn/shared`.

## Open-source readiness

Private today; structured to open cleanly:
- The junk-drawer / internal zones stay **gitignored** (`assets/`, `requests/`, `docs/research/`)
  and never ship. See [folder-structure](../ARCHITECTURE/folder-structure.md).
- **Prerequisite before flipping to public (tracked separately):** several committed docs still carry
  **internal-history references** that must be scrubbed first. This is a required gate, not optional.
- Add the remaining community files (README already exists; add CONTRIBUTING / SECURITY / CODEOWNERS)
  as part of the same public-readiness pass.

## Consequences

- Every change is typechecked/built/tested before merge; regressions caught in CI, not on the box.
- Versioned images exist in a registry → deploys can move from "build on the box" to "pull a tag."
- The release branch is defined but unenforced until Pro/public — an accepted interim gap.
- The repo can be opened with a license already in place, once the scrub + community files land.

## Action items

1. ✅ CI workflow (typecheck/build/test).
2. ✅ ghcr image publishing (wn-server + wn-web).
3. ✅ AGPL-3.0 license + SPDX fields.
4. ⏳ Protect `main` — once the repo is public (free) or on GitHub Pro. Ruleset drafted.
5. ⏳ Pre-public scrub of internal-history references + add CONTRIBUTING / SECURITY / CODEOWNERS.
6. ⏳ (Later) switch the deploy to **pull** ghcr images instead of building on the box.

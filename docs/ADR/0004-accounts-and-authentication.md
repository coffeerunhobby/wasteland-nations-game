# ADR-0004: Accounts & Authentication

**Status:** Accepted (implementation pending)
**Date:** 2026-07-07
**Deciders:** the maintainer
**Related:** [ADR-0001](0001-tech-stack-and-architecture.md) (persistence model), [game-state.md](../MECHANICS/game-state.md) (the save payload)

---

## Context

Persistence today has **no identity or ownership**. The save route is `GET/PUT /api/save/:id`
([`server/src/index.ts`](../../server/src/index.ts), [`server/src/saves.ts`](../../server/src/saves.ts)),
where `:id` is a client-supplied path param validated for **format only** (`isPlayerId`:
`^[a-z0-9][a-z0-9-]{0,63}$`). The client hardcodes the id **`commander`**, so `/api/save/commander`
is a single global save that **anyone who knows the URL can read or overwrite**. There is no session,
no secret, no per-user row — the "player" is a guessable public string.

This blocks everything identity-shaped: private saves, a raid targeting *another player's* base
(combat.md §12 is server-authoritative but player-agnostic), leaderboards, alliances (deferred in
ADR-0001), and even trusting that a given save belongs to a given human.

We want to close the ownership hole **now**, without putting a signup wall in front of a game whose
whole pitch is "salvage → build → raid in your first session".

## Decision

**Guest-token-first accounts.** Every visitor becomes a real account silently; linking an email or
OAuth identity is an optional later upgrade, not a prerequisite.

1. **Silent guest account.** On the first `/api/*` request without a valid session cookie, the server
   creates a `users` row (opaque id) and issues a **random 256-bit token** in an **HttpOnly, Secure,
   SameSite=Lax** cookie. The DB stores only the token's **hash** (treated like a password); the cookie
   holds the plaintext. That cookie authenticates every subsequent request.
2. **Saves key on the authenticated user, never on client input.** A Fastify `preHandler` resolves the
   cookie → `req.userId`. The save routes use `req.userId`; the guessable `:id` path param is retired.
   `player_saves.player_id` becomes the opaque user id.
3. **Linking is deferred.** A guest can later attach an email (magic-link or password) or an OAuth
   identity (Google/Discord) to **recover/transfer** the account across devices. Guest accounts are
   full accounts; linking only adds a second way to authenticate. Not in the first slice.

### Why this fits

- **Secures saves immediately**: the id stops being a guessable string and becomes an unguessable
  secret the browser can't leak to JS (HttpOnly). No base is readable/writable by a stranger.
- **No friction**: the player never sees a login screen to start playing — matches the vertical-slice
  goal and the canonical "just play" feel.
- **Forward-compatible**: multiplayer/leaderboards/alliances get a stable opaque user id to reference;
  linking is additive.

### Security notes

- Token: 256-bit CSPRNG, stored as a hash server-side; rotate on link. Cookie `HttpOnly; Secure;
  SameSite=Lax; Path=/; Max-Age` long-lived. TLS is already terminated by the Cloudflare tunnel.
- `SameSite=Lax` blocks cross-site state-changing `PUT`s (basic CSRF cover for the slice); revisit a
  CSRF token / custom-header requirement if we add cross-origin clients.
- Rate-limit save writes per user; keep the `MAX_SAVE_BYTES` body cap.

## Options Considered

#### Option A: Guest token → link later  ✅ chosen
Secures saves with zero signup friction; linking (email/OAuth) is a deferred recovery path.

#### Option B: Email + password up front  ❌ rejected for the slice
A real login wall before play; needs verify/reset/lockout flows and password storage. More UX than the
slice warrants. Available later as a **link** target on top of Option A.

#### Option C: OAuth-only (social login)  ❌ rejected for the slice
No passwords to hold, but a hard third-party dependency + app registration, and still a wall before
play. Best as a **link** option, not the front door.

#### Option D: Keep the guessable `:id`  ❌ rejected
The status quo: no ownership, any base readable/overwritable. This ADR exists to end it.

## Consequences

- New `users` table + session `preHandler`; the save routes change from client-supplied `:id` to
  cookie-derived `req.userId`. `isPlayerId` stays for internal id shape only.
- The legacy lone `commander` save must be **claimed once** (handed to the first guest that has no save,
  or explicitly seeded to a dev account) before the guessable route is retired — otherwise it orphans.
- Guest accounts are **ephemeral until linked**: clearing cookies / incognito / a new device = a new
  empty account. This is the accepted trade-off; **linking is the recovery story** and is deferred.
- The client drops the hardcoded `commander` id and calls `/api/save` (no id); localStorage stays a
  per-user *cache*, the server is authoritative (newer-wins by `savedAt`, unchanged).

## Action Items — first slice (secure the save; defer linking)

1. **`users` table**: `id` (opaque), `guest_token_hash`, `created_at`; nullable `email` / `oauth_*`
   columns reserved for linking.
2. **Session `preHandler`** (Fastify): parse cookie → look up user by token hash → create a guest +
   `Set-Cookie` if absent → attach `req.userId`.
3. **Rewrite save routes** to key on `req.userId`; delete the `:id` param path.
4. **Claim-once migration** of the existing `commander` save, then retire the guessable route.
5. **Client**: remove the hardcoded `commander`; call cookie-authed `/api/save`; namespace the
   localStorage cache per user.

## Deferred (later ADRs / slices)

- **Account linking**: attach email (magic-link/password) or OAuth to a guest for cross-device
  recovery/transfer; multi-session tokens; explicit logout.
- Leaderboards / alliances / marketplace identity (already deferred in ADR-0001) build on the user id.

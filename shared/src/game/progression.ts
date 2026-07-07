/**
 * Player progression — the XP ⇄ level curve. The single source of leveling math,
 * imported identically by client and server. Implements docs/MECHANICS/progression.md.
 *
 * Values are kept EXACT (no rounding) everywhere in the rules — rounding is a display
 * concern and happens only at the interface (see `xpForLevelDisplay`).
 */

/** Gold paid per level crossed, collected on the LEVEL UP screen's CONTINUE (one of
 *  gold's three canonical faucets: chapter endings, level-ups, real money). */
export const LEVEL_UP_GOLD = 5;
/** Base coefficient `a`: total XP to reach level 0 (the curve's anchor).
 *  Retuned twice on 2026-07-04 (owner: "the level progression is too fast", then "yes, retune"
 *  to soften the doubling tail): a=40, r=1.7 keeps the slowed early game (level 1 after ~two
 *  quests, chapters 1–2 ≈ level 5) while level 10 costs ~8k total instead of 25.6k. */
export const XP_BASE = 40;
/** Growth per level `r`: each level costs `r`× the previous level's total. */
export const XP_GROWTH = 1.7;

/**
 * Forward — exact total (cumulative) XP required to *be* level `L`.
 * Closed-form `a · r^L`, so no running sum is needed. NOT rounded.
 */
export function xpForLevel(level: number): number {
  return XP_BASE * Math.pow(XP_GROWTH, level);
}

/**
 * Inverse — the level a given total `xp` has reached: `floor( log(xp/a) / log(r) )`.
 * Log base is irrelevant (it cancels in the ratio). Returns 0 for xp ≤ XP_BASE.
 */
export function levelForXp(xp: number): number {
  if (xp <= XP_BASE) return 0;
  return Math.floor(Math.log(xp / XP_BASE) / Math.log(XP_GROWTH));
}

/** Display helper — the forward curve rounded for the UI (the only place we round). */
export function xpForLevelDisplay(level: number): number {
  return Math.round(xpForLevel(level));
}

/**
 * HUD decomposition — the badge level plus progress INTO it: "into / span XP" toward the
 * next level (the canonical `69 / 100 XP` bar). Values are EXACT (callers round, per the
 * rounding-at-the-interface rule). Level 0 measures from 0 XP: the curve's 40-XP anchor
 * sits below the first threshold (`xpForLevel(1)` = 68), so a fresh commander reads 0 / 68.
 */
export function levelProgress(xp: number): { level: number; into: number; span: number } {
  const level = levelForXp(xp);
  const prev = level === 0 ? 0 : xpForLevel(level);
  const span = xpForLevel(level + 1) - prev;
  return { level, into: Math.max(0, Math.min(span, xp - prev)), span };
}

// ── Reputation level ────────────────────────────────────────────────────────
// Fitted from the canonical LEADERBOARD (owner-supplied capture, 2026-07-04): ten
// (points, level) rows spanning rep levels 17–19. Thresholds are QUADRATIC — level L is held
// from `REP_LEVEL_COEFF · L²` points — and c = 52 is the ONLY integer the rows admit
// (constraints pin c to (51.80, 52.87]); it reproduces all ten rows exactly.
// Data: 19521→19 · 18701/18230/17848→18 · 16261/16238/15834/15653/15573/15281→17.

/** Quadratic coefficient for reputation levels: level L starts at `52·L²` points. */
export const REP_LEVEL_COEFF = 52;

/** Reputation level held at `points`: `floor(sqrt(points / 52))`. Points never go below 0. */
export function repLevelForPoints(points: number): number {
  return Math.floor(Math.sqrt(Math.max(0, points) / REP_LEVEL_COEFF));
}

/** Total reputation points at which level `L` begins (exact: `52·L²`). */
export function repPointsForLevel(level: number): number {
  return REP_LEVEL_COEFF * level * level;
}

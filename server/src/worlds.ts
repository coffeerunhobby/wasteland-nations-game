import { query } from './db';
import { makeRaiderBase, makeStagingCamp } from '@wn/shared';
import type { BattleBase } from '@wn/shared';

/**
 * WORLD BASES — the server-authoritative home of generated raid camps (combat.md §12; ADR-0001).
 * ONE frozen artifact per (worldSeed, site): the FIRST generation is persisted and every later read
 * returns that stored row byte-for-byte — "random but set in stone", enforced server-side.
 * Generation is the same pure @wn/shared function the client uses as its offline fallback, so both
 * paths yield identical artifacts.
 */
const SITES = {
  axle: makeRaiderBase,
  staging: makeStagingCamp,
} as const;
export type SiteId = keyof typeof SITES;
export const isSiteId = (s: string): s is SiteId => Object.prototype.hasOwnProperty.call(SITES, s);

/** The frozen base for (seed, site) — generated once, then served from the table forever.
 *  INSERT … ON CONFLICT DO NOTHING makes concurrent first-hits safe: exactly one write wins. */
export async function getBase(seed: number, site: SiteId): Promise<BattleBase> {
  const hit = await query<{ artifact: string }>('SELECT artifact FROM world_bases WHERE world_seed = $1 AND site = $2', [seed, site]);
  if (hit.rowCount && hit.rows[0]) return JSON.parse(hit.rows[0].artifact) as BattleBase;
  await query('INSERT INTO world_bases (world_seed, site, artifact) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [seed, site, JSON.stringify(SITES[site](seed))]);
  const won = await query<{ artifact: string }>('SELECT artifact FROM world_bases WHERE world_seed = $1 AND site = $2', [seed, site]);
  return JSON.parse(won.rows[0]!.artifact) as BattleBase;
}

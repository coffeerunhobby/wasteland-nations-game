import { query } from './db';

/**
 * PLAYER SAVES — the durable home of a player's progress (game-state.md §Server), now keyed on the
 * AUTHENTICATED user (ADR-0004) instead of a guessable id. localStorage is only a cache; this table
 * is the truth. Newer-wins by the client's own `savedAt` stamp (epoch ms in the payload): a write
 * older than what's stored is ignored, so a stale tab can't clobber fresher progress.
 */

/** ~4 MB guard — a save is a few hundred KB of JSON; anything bigger is a bug or abuse. */
export const MAX_SAVE_BYTES = 4 * 1024 * 1024;

export async function getSave(userId: string): Promise<{ data: string; savedAt: number } | null> {
  const r = await query<{ data: string; saved_at: string }>('SELECT data, saved_at FROM player_saves WHERE user_id = $1', [userId]);
  if (r.rowCount === 0) return null;
  return { data: r.rows[0]!.data, savedAt: Number(r.rows[0]!.saved_at) };
}

/** Upsert, NEWER-WINS: an older write is silently ignored; always returns the stored stamp so the
 *  client can tell if it lost. */
export async function putSave(userId: string, data: string, savedAt: number): Promise<{ savedAt: number }> {
  const r = await query<{ saved_at: string }>(
    `INSERT INTO player_saves (user_id, data, saved_at, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, saved_at = excluded.saved_at, updated_at = now()
       WHERE excluded.saved_at >= player_saves.saved_at
     RETURNING saved_at`,
    [userId, data, savedAt],
  );
  if (r.rowCount && r.rows[0]) return { savedAt: Number(r.rows[0].saved_at) }; // our write won (or first)
  const cur = await query<{ saved_at: string }>('SELECT saved_at FROM player_saves WHERE user_id = $1', [userId]);
  return { savedAt: Number(cur.rows[0]!.saved_at) }; // stale write blocked → report the stored stamp
}

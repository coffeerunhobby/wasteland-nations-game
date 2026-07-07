// One-time migration: legacy SQLite (the SQLite-first bootstrap) → Postgres (accounts era, ADR-0004).
//
// Runs INSIDE the wn-server container, which already has `pg`, the DATABASE_URL env, and the old
// wn.sqlite on the mounted /data volume. It copies the frozen world bases and the owner's town out
// of the legacy DB and seeds them into Postgres — minting a GUEST named 'Commander' that owns the
// migrated town, plus a session token you paste into the browser to *adopt* that guest. You then
// register through the UI (which upgrades the guest in place) to lock it with an email + password.
// Reading the legacy file is read-only; the deploy never deletes it, so this is safe to re-run.
//
//   docker compose -f docker-compose.deploy.yml exec wn-server node scripts/migrate-sqlite-to-pg.mjs
//
// Refuses to run if Postgres already holds a player save (pass --force to seed a second town).
// Legacy id defaults to 'commander' (the single-player slice); override with --player=<id>.

import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import pg from 'pg';

const SQLITE_PATH = process.env.WN_DB ?? '/data/wn.sqlite';
const LEGACY_ID = process.argv.find((a) => a.startsWith('--player='))?.slice('--player='.length) ?? 'commander';
const FORCE = process.argv.includes('--force');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

async function main() {
  // 0. guard — don't clobber an already-populated Postgres.
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM player_saves');
  if (rows[0].n > 0 && !FORCE) {
    throw new Error(`Postgres already holds ${rows[0].n} player save(s) — refusing (pass --force to seed anyway).`);
  }

  // 1. frozen raid camps — copy verbatim so the exact stored artifacts survive (skip any already there).
  const bases = sqlite.prepare('SELECT world_seed, site, artifact FROM world_bases').all();
  let baseN = 0;
  for (const b of bases) {
    const r = await pool.query(
      'INSERT INTO world_bases (world_seed, site, artifact) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [b.world_seed, b.site, b.artifact],
    );
    baseN += r.rowCount;
  }

  // 2. the owner's town → a fresh guest that owns it + a session token to adopt it.
  const save = sqlite.prepare('SELECT data, saved_at FROM player_saves WHERE player_id = ?').get(LEGACY_ID);
  if (!save) throw new Error(`no legacy save for player_id='${LEGACY_ID}' in ${SQLITE_PATH}`);

  const client = await pool.connect();
  let token, userId;
  try {
    await client.query('BEGIN');
    const u = await client.query("INSERT INTO users (username, is_guest) VALUES ('Commander', TRUE) RETURNING id");
    userId = u.rows[0].id;
    await client.query('INSERT INTO player_saves (user_id, data, saved_at) VALUES ($1, $2, $3)', [
      userId,
      save.data,
      save.saved_at,
    ]);
    token = randomBytes(32).toString('hex');
    await client.query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [sha256(token), userId]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  console.log(`\n✓ migrated ${baseN} world base(s); town → new guest user #${userId} (saved_at=${save.saved_at})`);
  console.log('\nAdopt the town — paste into the browser console on https://example.com :\n');
  console.log(
    `  localStorage.clear(); document.cookie='wn_session=${token}; path=/; max-age=31536000; secure; samesite=lax'; location.reload();\n`,
  );
  console.log('Then click your portrait → REGISTER / LOG IN to lock it with an email + password.\n');
}

main()
  .then(() => pool.end())
  .catch((e) => {
    console.error('\n✗', e.message);
    return pool.end().finally(() => process.exit(1));
  });

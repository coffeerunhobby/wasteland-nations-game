import pg from 'pg';

/**
 * The server's Postgres pool (ADR-0001: the durable relational store). Replaced the SQLite-first
 * bootstrap once accounts landed — the module boundary was designed for this drop-in swap. One pool
 * per process; feature modules own their tables, all created (idempotently) by {@link initDb} on
 * startup. `pg` is pure-JS (no native build).
 */
const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL is required (postgres://user:pass@host:5432/db)');

export const pool = new pg.Pool({ connectionString, max: 10 });

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params as unknown[]);
}

/** Create every table (idempotent) — run once at startup before the server accepts requests. */
export async function initDb(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id            BIGSERIAL PRIMARY KEY,
      username      TEXT NOT NULL,
      email         TEXT UNIQUE,               -- NULL for a pure guest
      password_hash TEXT,                       -- NULL for a pure guest
      is_guest      BOOLEAN NOT NULL DEFAULT TRUE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,              -- sha256 of the cookie token (plaintext never lands here)
      user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen  TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- one save per user (game-state.md §Server); newer-wins by the client's savedAt stamp.
    CREATE TABLE IF NOT EXISTS player_saves (
      user_id    BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data       TEXT NOT NULL,
      saved_at   BIGINT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- frozen raid camps: one artifact per (worldSeed, site), generated once (combat.md §12).
    CREATE TABLE IF NOT EXISTS world_bases (
      world_seed   BIGINT NOT NULL,
      site         TEXT NOT NULL,
      artifact     TEXT NOT NULL,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (world_seed, site)
    );
  `);
}

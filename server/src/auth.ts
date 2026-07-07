import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { query } from './db';

/**
 * Accounts & sessions (ADR-0004: guest-token-first). Every visitor gets a silent GUEST account +
 * an unguessable session token in an HttpOnly cookie; registering UPGRADES that guest in place
 * (so their town carries over), and login mints a fresh session. Passwords are hashed with scrypt
 * (node:crypto — no native dep); the DB stores only the salt+hash and the sha256 of session tokens.
 */
export interface User {
  id: string;
  username: string;
  email: string | null;
  isGuest: boolean;
}

export const SESSION_COOKIE = 'wn_session';
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

// ---- password hashing (scrypt) ----------------------------------------------
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---- validation -------------------------------------------------------------
export const validUsername = (s: unknown): s is string => typeof s === 'string' && /^[\p{L}\p{N} _.'-]{2,24}$/u.test(s);
export const validEmail = (s: unknown): s is string => typeof s === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) && s.length <= 254;
export const validPassword = (s: unknown): s is string => typeof s === 'string' && s.length >= 8 && s.length <= 200;

// ---- sessions ---------------------------------------------------------------
/** Mint a session for `userId`; returns the PLAINTEXT token to set in the cookie. */
export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [sha256(token), userId]);
  return token;
}
export async function destroySession(token: string): Promise<void> {
  await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}
/** Resolve a cookie token to its user (and touch last_seen), or null. */
export async function userForToken(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const r = await query<{ id: string; username: string; email: string | null; is_guest: boolean }>(
    `SELECT u.id, u.username, u.email, u.is_guest
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [sha256(token)],
  );
  if (r.rowCount === 0) return null;
  void query('UPDATE sessions SET last_seen = now() WHERE token_hash = $1', [sha256(token)]).catch(() => {});
  const row = r.rows[0]!;
  return { id: String(row.id), username: row.username, email: row.email, isGuest: row.is_guest };
}

// ---- accounts ---------------------------------------------------------------
export async function createGuest(): Promise<User> {
  const username = 'Commander';
  const r = await query<{ id: string }>('INSERT INTO users (username, is_guest) VALUES ($1, TRUE) RETURNING id', [username]);
  return { id: String(r.rows[0]!.id), username, email: null, isGuest: true };
}

/** Thrown when the current session already belongs to a full (non-guest) account. */
export class AlreadyRegisteredError extends Error {}
/** pg unique-violation on the email index. */
export const isEmailTaken = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { code?: string }).code === '23505';

/** Upgrade the CURRENT guest to a full account (preserves their save). */
export async function registerAccount(currentUserId: string, username: string, email: string, password: string): Promise<User> {
  const r = await query<{ id: string; username: string; email: string | null; is_guest: boolean }>(
    `UPDATE users SET username = $2, email = $3, password_hash = $4, is_guest = FALSE
       WHERE id = $1 AND is_guest = TRUE
     RETURNING id, username, email, is_guest`,
    [currentUserId, username, email.toLowerCase(), hashPassword(password)],
  );
  if (r.rowCount === 0) throw new AlreadyRegisteredError('already signed in to an account');
  const row = r.rows[0]!;
  return { id: String(row.id), username: row.username, email: row.email, isGuest: row.is_guest };
}

/** Verify credentials; returns the user on success, null on bad email/password. */
export async function login(email: string, password: string): Promise<User | null> {
  const r = await query<{ id: string; username: string; email: string | null; password_hash: string | null; is_guest: boolean }>(
    'SELECT id, username, email, password_hash, is_guest FROM users WHERE email = $1',
    [email.toLowerCase()],
  );
  if (r.rowCount === 0) return null;
  const row = r.rows[0]!;
  if (!row.password_hash || !verifyPassword(password, row.password_hash)) return null;
  return { id: String(row.id), username: row.username, email: row.email, isGuest: row.is_guest };
}

/** Set a new password for the authenticated user (no current-password check — the session already
 *  authenticates them; owner, 2026-07-07). */
export async function changePassword(userId: string, newPassword: string): Promise<void> {
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hashPassword(newPassword)]);
}

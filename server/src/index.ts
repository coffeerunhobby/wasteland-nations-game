import Fastify from 'fastify';
import type { FastifyReply } from 'fastify';
import cookie from '@fastify/cookie';
import { initDb } from './db';
import { getBase, isSiteId } from './worlds';
import { getSave, putSave, MAX_SAVE_BYTES } from './saves';
import {
  SESSION_COOKIE,
  userForToken,
  createSession,
  destroySession,
  createGuest,
  registerAccount,
  login,
  changePassword,
  validUsername,
  validEmail,
  validPassword,
  AlreadyRegisteredError,
  isEmailTaken,
  type User,
} from './auth';

// req.user is populated by the preHandler below (a guest is created if there's no valid session).
declare module 'fastify' {
  interface FastifyRequest {
    user: User;
  }
}

const app = Fastify({ logger: true });
await app.register(cookie);

const SECURE = process.env['NODE_ENV'] === 'production'; // Secure cookie behind TLS in prod
const YEAR = 60 * 60 * 24 * 365;
function setSession(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, secure: SECURE, sameSite: 'lax', path: '/', maxAge: YEAR });
}
const pub = (u: User) => ({ username: u.username, email: u.email, isGuest: u.isGuest });

// Guest-token-first: resolve the session cookie → user; mint a silent guest if there's none.
app.addHook('preHandler', async (req, reply) => {
  let user = await userForToken(req.cookies[SESSION_COOKIE]);
  if (!user) {
    user = await createGuest();
    setSession(reply, await createSession(user.id));
  }
  req.user = user;
});

app.get('/api/health', async () => ({ ok: true }));

// ── auth ──────────────────────────────────────────────────────────────────
app.get('/api/auth/me', async (req) => pub(req.user));

app.post('/api/auth/register', async (req, reply) => {
  const { username, email, password } = (req.body ?? {}) as { username?: unknown; email?: unknown; password?: unknown };
  if (!validUsername(username)) return reply.code(400).send({ error: 'username must be 2–24 characters' });
  if (!validEmail(email)) return reply.code(400).send({ error: 'enter a valid email' });
  if (!validPassword(password)) return reply.code(400).send({ error: 'password must be at least 8 characters' });
  try {
    return pub(await registerAccount(req.user.id, username, email, password));
  } catch (e) {
    if (e instanceof AlreadyRegisteredError) return reply.code(409).send({ error: 'already signed in — log out first' });
    if (isEmailTaken(e)) return reply.code(409).send({ error: 'that email is already registered' });
    throw e;
  }
});

app.post('/api/auth/login', async (req, reply) => {
  const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown };
  if (typeof email !== 'string' || typeof password !== 'string') return reply.code(400).send({ error: 'need email + password' });
  const user = await login(email, password);
  if (!user) return reply.code(401).send({ error: 'wrong email or password' });
  setSession(reply, await createSession(user.id)); // fresh session on this device
  return pub(user);
});

app.post('/api/auth/logout', async (req, reply) => {
  const token = req.cookies[SESSION_COOKIE];
  if (token) await destroySession(token);
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
  return { ok: true }; // the next request mints a fresh guest
});

app.post('/api/auth/change-password', async (req, reply) => {
  if (req.user.isGuest) return reply.code(403).send({ error: 'guests have no password' });
  const { newPassword } = (req.body ?? {}) as { newPassword?: unknown };
  if (!validPassword(newPassword)) return reply.code(400).send({ error: 'password must be at least 8 characters' });
  await changePassword(req.user.id, newPassword);
  return { ok: true };
});

// ── player save (keyed on the authenticated user; no guessable id) ──────────
app.get('/api/save', async (req, reply) => {
  const row = await getSave(req.user.id);
  if (!row) return reply.code(404).send({ error: 'no save' });
  return { savedAt: row.savedAt, data: JSON.parse(row.data) as unknown };
});

app.put('/api/save', { bodyLimit: MAX_SAVE_BYTES }, async (req, reply) => {
  const body = (req.body ?? {}) as { savedAt?: unknown; data?: unknown };
  const savedAt = Number(body.savedAt);
  if (!Number.isFinite(savedAt) || savedAt <= 0 || typeof body.data !== 'object' || body.data === null) {
    return reply.code(400).send({ error: 'need { savedAt, data }' });
  }
  return putSave(req.user.id, JSON.stringify(body.data), Math.trunc(savedAt)); // newer-wins
});

// ── world bases (server-authoritative raid camps) ───────────────────────────
app.get('/api/world/:seed/base/:site', async (req, reply) => {
  const { seed, site } = req.params as { seed: string; site: string };
  const n = Number(seed);
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff || !isSiteId(site)) {
    return reply.code(400).send({ error: 'bad seed or site' });
  }
  return getBase(n, site);
});

await initDb();
const port = Number(process.env['PORT'] ?? 3000);
app
  .listen({ port, host: '0.0.0.0' })
  .then((addr) => app.log.info(`Wasteland Nations server listening on ${addr}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

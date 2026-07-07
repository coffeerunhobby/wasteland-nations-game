// Client for the server auth endpoints (ADR-0004). All requests send the HttpOnly session cookie
// (`credentials: 'include'`); the server resolves it to a user (minting a guest if needed).

export interface Me {
  username: string;
  email: string | null;
  isGuest: boolean;
}

const SAVE_CACHE_KEY = 'wn:layout:v1'; // must match IsoStage's STORAGE_KEY

async function body<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}
const post = (url: string, payload?: unknown): Promise<Response> => {
  const init: RequestInit = { method: 'POST', credentials: 'include' };
  if (payload !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(payload);
  }
  return fetch(url, init);
};

export const getMe = (): Promise<Me> => fetch('/api/auth/me', { credentials: 'include' }).then((r) => body<Me>(r));

export const register = (username: string, email: string, password: string): Promise<Me> =>
  post('/api/auth/register', { username, email, password }).then((r) => body<Me>(r));

export const login = (email: string, password: string): Promise<Me> =>
  post('/api/auth/login', { email, password }).then((r) => body<Me>(r));

export const logout = (): Promise<void> => post('/api/auth/logout').then((r) => body<void>(r));

export const changePassword = (newPassword: string): Promise<void> =>
  post('/api/auth/change-password', { newPassword }).then((r) => body<void>(r));

/** After an account switch (login / logout / register), drop the local save cache and reload so the
 *  new account's town loads clean from the server — no newer-wins conflict against the old cache. */
export function reloadForAccountSwitch(): void {
  try {
    localStorage.removeItem(SAVE_CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
  location.reload();
}

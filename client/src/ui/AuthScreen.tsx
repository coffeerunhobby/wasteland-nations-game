import { useState, type FormEvent } from 'react';
import { login, register, reloadForAccountSwitch } from '../api/auth';

/** Log in / create account. On success, reloads into the account's town (ADR-0004). Guest-first:
 *  the current guest is upgraded in place on register, so an in-progress town carries over. */
export function AuthScreen({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const register_ = mode === 'register';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (register_) await register(username.trim(), email.trim(), password);
      else await login(email.trim(), password);
      reloadForAccountSwitch();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Something went wrong');
      setBusy(false);
    }
  };

  return (
    <div className="wn-overlay auth-overlay" onClick={onClose}>
      <form className="wn-window auth-window" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="wn-window-title">{register_ ? 'CREATE ACCOUNT' : 'LOG IN'}</h3>
        {register_ && (
          <label className="auth-field">
            Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} autoComplete="username" required />
          </label>
        )}
        <label className="auth-field">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label className="auth-field">
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete={register_ ? 'new-password' : 'current-password'} required />
        </label>
        {err && <div className="auth-err">{err}</div>}
        <button className="wn-button auth-submit" type="submit" disabled={busy}>
          {busy ? '…' : register_ ? 'CREATE ACCOUNT' : 'LOG IN'}
        </button>
        <div className="auth-toggle">
          {register_ ? (
            <>Have an account? <button type="button" onClick={() => { setMode('login'); setErr(null); }}>Log in</button></>
          ) : (
            <>No account? <button type="button" onClick={() => { setMode('register'); setErr(null); }}>Create one</button></>
          )}
        </div>
        <button type="button" className="auth-close" onClick={onClose} aria-label="Close">✕</button>
      </form>
    </div>
  );
}

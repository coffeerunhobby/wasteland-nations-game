import { useState, type FormEvent } from 'react';
import type { Me } from '../api/auth';
import { logout, changePassword, reloadForAccountSwitch } from '../api/auth';

/** The profile window (opened by clicking the HUD portrait): username · email · set a new password
 *  (password + repeat, no current-password check) · log out. A guest sees a register/log-in prompt. */
export function ProfilePanel({ me, onClose, onAuth }: { me: Me; onClose: () => void; onAuth: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const doLogout = async () => {
    setBusy(true);
    try { await logout(); } catch { /* ignore */ }
    reloadForAccountSwitch();
  };
  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (pw.length < 8) return setMsg({ ok: false, text: 'Password must be at least 8 characters' });
    if (pw !== pw2) return setMsg({ ok: false, text: 'Passwords do not match' });
    setBusy(true);
    try {
      await changePassword(pw);
      setMsg({ ok: true, text: '✓ Password updated' });
      setPw(''); setPw2('');
    } catch (ex) {
      setMsg({ ok: false, text: ex instanceof Error ? ex.message : 'Failed' });
    }
    setBusy(false);
  };

  return (
    <div className="wn-overlay profile-overlay" onClick={onClose}>
      <div className="wn-window profile-window" onClick={(e) => e.stopPropagation()}>
        <h3 className="wn-window-title">{me.isGuest ? 'GUEST' : 'ACCOUNT'}</h3>

        <div className="profile-row"><span>Username</span><b>{me.username}</b></div>

        {me.isGuest ? (
          <>
            <p className="profile-note">
              You're playing as a guest — your town is saved to this browser. Create an account (or log
              in) to keep it and play across devices.
            </p>
            <button className="wn-button profile-authbtn" onClick={() => { onClose(); onAuth(); }}>REGISTER / LOG IN</button>
          </>
        ) : (
          <>
            <div className="profile-row"><span>Email</span><b>{me.email}</b></div>
            <form className="profile-pw" onSubmit={savePassword}>
              <label className="auth-field">
                Password
                <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} autoComplete="new-password" placeholder="8+ characters" />
              </label>
              <label className="auth-field">
                Repeat password
                <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
              </label>
              {msg && <div className={`profile-msg${msg.ok ? ' ok' : ' err'}`}>{msg.text}</div>}
              <div className="profile-actions">
                <button className="wn-button" type="submit" disabled={busy || !pw}>SAVE</button>
                <button className="wn-button wn-warning" type="button" onClick={doLogout} disabled={busy}>LOG OUT</button>
              </div>
            </form>
          </>
        )}

        <button type="button" className="auth-close" onClick={onClose} aria-label="Close">✕</button>
      </div>
    </div>
  );
}

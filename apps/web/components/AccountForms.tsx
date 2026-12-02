'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type Account } from '../lib/api';
import { Avatar } from './Avatar';
import { TwoFactorSection } from './TwoFactorSection';

const PASSWORD_MIN = 10;

/** Estado de un formulario: un mensaje de éxito o de error, y si está enviando. */
function useFormState() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [ok, setOk] = useState<string | undefined>();
  return {
    busy,
    error,
    ok,
    start() {
      setBusy(true);
      setError(undefined);
      setOk(undefined);
    },
    fail(message: string) {
      setBusy(false);
      setError(message);
    },
    done(message: string) {
      setBusy(false);
      setOk(message);
    },
  };
}

/**
 * Formularios de la cuenta: perfil, email, contraseña y verificación en dos pasos. La cuenta es global, así que estos
 * mismos formularios valen en el panel central y en cualquier comunidad.
 */
export function AccountForms() {
  const [account, setAccount] = useState<Account | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ account: Account }>('/account');
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setAccount(result.data.account);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!account) return <p className="notice">Cargando…</p>;

  return (
    <>
      <h2 className="page-title">Mi cuenta</h2>
      <p className="muted">Estos datos son los mismos en todas las comunidades y en el panel central.</p>
      <ProfileForm account={account} onSaved={setAccount} />
      <EmailForm account={account} onSaved={setAccount} />
      <PasswordForm />
      <TwoFactorSection />
    </>
  );
}

function ProfileForm({ account, onSaved }: { account: Account; onSaved: (account: Account) => void }) {
  const [displayName, setDisplayName] = useState(account.displayName);
  const [bio, setBio] = useState(account.bio);
  const [signature, setSignature] = useState(account.signature);
  const [avatarUrl, setAvatarUrl] = useState(account.avatarUrl);
  const state = useFormState();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    state.start();
    const result = await api<{ account: Account }>('/account/profile', {
      method: 'PATCH',
      body: { displayName, bio, signature, avatarUrl },
    });
    if (!result.ok) return state.fail(result.message);
    onSaved(result.data.account);
    setDisplayName(result.data.account.displayName);
    setBio(result.data.account.bio);
    setSignature(result.data.account.signature);
    setAvatarUrl(result.data.account.avatarUrl);
    state.done('Perfil guardado.');
  }

  return (
    <section>
      <h2>Perfil</h2>
      <form className="card form" onSubmit={submit}>
        <label>
          Nombre público
          <input required maxLength={64} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <div className="avatar-field">
          <Avatar name={displayName} url={avatarUrl.trim().startsWith('https://') ? avatarUrl.trim() : ''} size="lg" />
          <label>
            URL del avatar
            <input
              type="url"
              inputMode="url"
              maxLength={500}
              placeholder="https://… (vacío = sin avatar)"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
            />
            <small className="muted">Enlace a una imagen alojada fuera (por ejemplo, en Imgur). Se recorta en el hexágono.</small>
          </label>
        </div>
        <label>
          Biografía ({bio.length}/1000)
          <textarea rows={5} maxLength={1000} value={bio} onChange={(e) => setBio(e.target.value)} />
        </label>
        <label>
          Firma ({signature.length}/300)
          <textarea rows={2} maxLength={300} value={signature} onChange={(e) => setSignature(e.target.value)} />
        </label>
        {state.error && <p className="error">{state.error}</p>}
        {state.ok && <p className="success">{state.ok}</p>}
        <button type="submit" disabled={state.busy}>
          {state.busy ? 'Guardando…' : 'Guardar perfil'}
        </button>
      </form>
    </section>
  );
}

function EmailForm({ account, onSaved }: { account: Account; onSaved: (account: Account) => void }) {
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const state = useFormState();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    state.start();
    const result = await api<{ account: Account }>('/account/email', {
      method: 'PUT',
      body: { email, currentPassword },
    });
    if (!result.ok) return state.fail(result.message);
    onSaved(result.data.account);
    setEmail('');
    setCurrentPassword('');
    state.done('Email actualizado.');
  }

  return (
    <section>
      <h2>Email</h2>
      <form className="card form" onSubmit={submit}>
        <p className="muted">
          Email actual: <strong>{account.email}</strong>. Nadie más lo ve.
        </p>
        <label>
          Nuevo email
          <input type="email" autoComplete="off" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Contraseña actual
          <input
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </label>
        {state.error && <p className="error">{state.error}</p>}
        {state.ok && <p className="success">{state.ok}</p>}
        <button type="submit" disabled={state.busy}>
          {state.busy ? 'Guardando…' : 'Cambiar email'}
        </button>
      </form>
    </section>
  );
}

function PasswordForm() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const state = useFormState();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword !== repeat) return state.fail('Las dos contraseñas nuevas no coinciden');
    state.start();
    const result = await api('/account/password', { method: 'PUT', body: { currentPassword, newPassword } });
    if (!result.ok) return state.fail(result.message);
    setCurrentPassword('');
    setNewPassword('');
    setRepeat('');
    state.done('Contraseña cambiada. Se han cerrado tus otras sesiones; esta sigue abierta.');
  }

  return (
    <section>
      <h2>Contraseña</h2>
      <form className="card form" onSubmit={submit}>
        <label>
          Contraseña actual
          <input
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </label>
        <label>
          Nueva contraseña (mínimo {PASSWORD_MIN} caracteres)
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN}
            maxLength={128}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </label>
        <label>
          Repite la nueva contraseña
          <input
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
          />
        </label>
        {state.error && <p className="error">{state.error}</p>}
        {state.ok && <p className="success">{state.ok}</p>}
        <button type="submit" disabled={state.busy}>
          {state.busy ? 'Guardando…' : 'Cambiar contraseña'}
        </button>
      </form>
    </section>
  );
}

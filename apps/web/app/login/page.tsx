'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useCommunityName } from '../../components/useCommunityName';
import { useRedirectIfSignedIn } from '../../components/useRedirectIfSignedIn';
import { api, setCsrfToken, type Me } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  const communityName = useCommunityName();
  useRedirectIfSignedIn();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api<Me>('/auth/login', { method: 'POST', body: { email, password } });
    if (!result.ok) {
      setError(result.message);
      setBusy(false);
      return;
    }
    setCsrfToken(result.data.csrfToken);
    // En una comunidad se entra al foro; en el panel central, al panel.
    router.push(result.data.user.role === 'admin' || result.data.user.role === 'member' ? '/' : '/panel');
  }

  return (
    <main className="auth">
      <span className="logo hex auth-logo" aria-hidden="true">
        G
      </span>
      <h1>{communityName ?? 'Panel central'}</h1>
      <p className="subtitle">
        {communityName ? 'Entra con tu cuenta para participar' : 'Entra con tu cuenta para gestionar tus comunidades'}
      </p>

      <form className="card form" onSubmit={submit}>
        <label>
          Email
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Contraseña
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>

      <p className="hint">
        ¿No tienes cuenta? <Link href="/register">Crea una</Link>
      </p>
      <p className="hint">
        <Link href="/">Estado de la infraestructura</Link>
      </p>
    </main>
  );
}

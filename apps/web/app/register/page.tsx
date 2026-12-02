'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { PublicTemplates, TemplatePage } from '../../components/CommunityCustomization';
import { useCommunityName } from '../../components/useCommunityName';
import { useRedirectIfSignedIn } from '../../components/useRedirectIfSignedIn';
import { TwoFactorField } from '../../components/TwoFactorField';
import { api, setCsrfToken, TWO_FACTOR_CODES, type Me } from '../../lib/api';

/** Los datos de estas páginas son los generales (comunidad, enlaces, variables propias). */
const NO_DATA: Record<string, unknown> = {};

export default function RegisterPage() {
  const router = useRouter();
  const communityName = useCommunityName();
  useRedirectIfSignedIn();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // La cuenta tiene la verificación en dos pasos: se pide también el código.
  const [needCode, setNeedCode] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password') ?? '');
    const code = needCode ? String(data.get('code') ?? '').trim() : undefined;
    setBusy(true);
    setError(undefined);
    const result = await api<Me>('/auth/register', { method: 'POST', body: { email, displayName, password, ...(code ? { code } : {}) } });
    if (!result.ok) {
      if (result.code && TWO_FACTOR_CODES.includes(result.code)) setNeedCode(true);
      // La primera vez basta con que aparezca el campo; si el código no vale, sí se explica.
      setError(result.code === 'two_factor_required' ? undefined : result.message);
      setBusy(false);
      return;
    }
    setCsrfToken(result.data.csrfToken);
    // En una comunidad se entra al foro; en el panel central, al panel.
    router.push(result.data.user.role === 'admin' || result.data.user.role === 'member' ? '/' : '/panel');
  }

  const form = (
    <form className="card form" onSubmit={submit}>
      <label>
        Nombre
        <input required maxLength={64} autoComplete="nickname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </label>
      <label>
        Email
        <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Contraseña
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          name="password"
          // Sin value: así lo escrito nunca pasa al HTML (un CSS con [value$="a"] podría leerlo).
        />
      </label>
      {needCode && <TwoFactorField />}
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Creando cuenta…' : 'Crear cuenta'}
      </button>
    </form>
  );

  const fallback = (
    <main className="auth">
      <span className="logo hex auth-logo" aria-hidden="true">
        G
      </span>
      <h1>Crear cuenta</h1>
      <p className="subtitle">
        {communityName
          ? `Crea tu cuenta para unirte a ${communityName}.`
          : 'Con tu cuenta podrás gestionar tus comunidades. Para crear una nueva, el propietario de la plataforma tiene que activarte el permiso.'}
      </p>

      {form}

      <p className="hint">
        ¿Ya tienes cuenta? <Link href="/login">Entrar</Link>
      </p>
    </main>
  );

  // La plantilla templates/registro.html solo existe en una comunidad (en el panel central, el diseño de siempre).
  return (
    <PublicTemplates communityName={communityName}>
      <TemplatePage name="registro" data={NO_DATA} components={{ formulario: () => form }} fallback={fallback} loading={fallback} />
    </PublicTemplates>
  );
}

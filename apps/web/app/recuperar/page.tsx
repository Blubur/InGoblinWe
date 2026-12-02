'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useCommunityName } from '../../components/useCommunityName';
import { api } from '../../lib/api';

/**
 * /recuperar: «He olvidado mi contraseña». Pide el correo y la API envía un enlace a /restablecer.
 * La respuesta es la misma tenga o no cuenta ese correo. Como /verificar, es una página de la cuenta
 * (sirve igual en cualquier foro y en el panel central) y no pasa por las plantillas de la comunidad.
 */
export default function ForgotPasswordPage() {
  const communityName = useCommunityName();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'unavailable'>('idle');
  const [error, setError] = useState<string | undefined>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState('sending');
    setError(undefined);
    const result = await api<{ status: 'sent' | 'unavailable' }>('/auth/forgot-password', { method: 'POST', body: { email } });
    if (!result.ok) {
      setState('idle');
      setError(result.message);
      return;
    }
    setState(result.data.status);
  }

  return (
    <main className="auth">
      <span className="logo hex auth-logo" aria-hidden="true">
        G
      </span>
      <h1>{communityName ?? 'Panel central'}</h1>
      <p className="subtitle">Recuperar la contraseña</p>

      {state === 'sent' ? (
        <div className="card">
          <p className="success">
            Si hay una cuenta con <strong>{email}</strong>, te hemos enviado un enlace para poner una contraseña nueva. Vale 1 hora.
          </p>
          <p className="muted">Si no lo ves en unos minutos, mira en la carpeta de spam.</p>
        </div>
      ) : state === 'unavailable' ? (
        <div className="card">
          <p className="error">Este sitio no puede enviar correos ahora mismo, así que no podemos mandarte el enlace.</p>
          <p className="muted">Pide a quien administra la plataforma que te ayude a recuperar el acceso.</p>
        </div>
      ) : (
        <form className="card form" onSubmit={submit}>
          <p className="muted">Escribe el correo de tu cuenta y te enviaremos un enlace para elegir una contraseña nueva.</p>
          <label>
            Email
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit" disabled={state === 'sending'}>
            {state === 'sending' ? 'Enviando…' : 'Enviarme el enlace'}
          </button>
        </form>
      )}

      <p className="hint">
        <Link href="/login">Volver a entrar</Link>
      </p>
    </main>
  );
}

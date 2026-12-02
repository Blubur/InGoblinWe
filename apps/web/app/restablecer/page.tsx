'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useCommunityName } from '../../components/useCommunityName';
import { api, setCsrfToken } from '../../lib/api';

const MIN_LENGTH = 10;

/**
 * /restablecer?token=…: poner una contraseña nueva con el enlace que llegó por correo. No hace falta
 * tener la sesión abierta (el enlace es la prueba). Al cambiarla se cierran todas las sesiones de la
 * cuenta, así que después hay que volver a entrar.
 */
export default function ResetPasswordPage() {
  const communityName = useCommunityName();
  const [token, setToken] = useState<string | null | undefined>();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'done'>('idle');
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token'));
    // El enlace no se queda en la barra ni en el historial.
    window.history.replaceState(null, '', '/restablecer');
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    if (password !== repeat) {
      setError('Las dos contraseñas no coinciden.');
      return;
    }
    setState('saving');
    setError(undefined);
    const result = await api('/auth/reset-password', { method: 'POST', body: { token, password } });
    if (!result.ok) {
      setState('idle');
      setError(result.message);
      return;
    }
    // Todas las sesiones se han cerrado, también la de este navegador si la había.
    setCsrfToken(undefined);
    setState('done');
  }

  return (
    <main className="auth">
      <span className="logo hex auth-logo" aria-hidden="true">
        G
      </span>
      <h1>{communityName ?? 'Panel central'}</h1>
      <p className="subtitle">Elegir una contraseña nueva</p>

      {token === undefined ? (
        <p className="notice">Cargando…</p>
      ) : token === null ? (
        <div className="card">
          <p className="error">Falta el enlace completo: ábrelo desde el correo.</p>
          <p>
            <Link href="/recuperar">Pedir otro enlace</Link>
          </p>
        </div>
      ) : state === 'done' ? (
        <div className="card">
          <p className="success">¡Listo! Ya tienes la contraseña nueva. Por seguridad hemos cerrado todas tus sesiones.</p>
          <p>
            <Link href="/login" className="button-link">
              Entrar
            </Link>
          </p>
        </div>
      ) : (
        <form className="card form" onSubmit={submit}>
          <label>
            Contraseña nueva
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_LENGTH}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label>
            Repítela
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_LENGTH}
              maxLength={128}
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          </label>
          <p className="muted small-text">Al menos {MIN_LENGTH} caracteres. Al guardarla se cerrarán todas tus sesiones abiertas.</p>
          {error && (
            <p className="error">
              {error} {/enlace/i.test(error) && <Link href="/recuperar">Pedir otro enlace</Link>}
            </p>
          )}
          <button type="submit" disabled={state === 'saving'}>
            {state === 'saving' ? 'Guardando…' : 'Guardar la contraseña'}
          </button>
        </form>
      )}
    </main>
  );
}

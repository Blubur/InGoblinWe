'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';

/**
 * /verificar?token=…: confirma el correo con el enlace que llegó por email. No hace falta tener la
 * sesión abierta (el enlace es la prueba). Funciona en cualquier foro y en el panel central.
 */
export default function VerifyEmailPage() {
  const [state, setState] = useState<'checking' | 'ok' | 'error'>('checking');
  const [message, setMessage] = useState<string | undefined>();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return; // En desarrollo React monta dos veces: el enlace solo vale una.
    done.current = true;
    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) {
      setState('error');
      setMessage('Falta el enlace completo: ábrelo desde el correo.');
      return;
    }
    // El enlace no se queda en la barra ni en el historial.
    window.history.replaceState(null, '', '/verificar');
    void api('/auth/verify-email', { method: 'POST', body: { token } }).then((result) => {
      if (result.ok) setState('ok');
      else {
        setState('error');
        setMessage(result.message);
      }
    });
  }, []);

  return (
    <main className="auth">
      <div className="card">
        <h1>Confirmar el correo</h1>
        {state === 'checking' && <p className="notice">Comprobando el enlace…</p>}
        {state === 'ok' && (
          <>
            <p className="success">¡Listo! Tu correo está confirmado: ya puedes participar.</p>
            <p>
              <Link href="/">Ir al foro</Link>
            </p>
          </>
        )}
        {state === 'error' && (
          <>
            <p className="error">{message}</p>
            <p className="muted">Puedes pedir otro enlace desde el aviso que aparece arriba en el foro al entrar.</p>
            <p>
              <Link href="/">Ir al foro</Link>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

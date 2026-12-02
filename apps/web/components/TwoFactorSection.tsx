'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';

interface Status {
  enabled: boolean;
  recoveryCodesLeft: number;
}

/** La clave en grupos de 4 (más fácil de escribir a mano en la app). */
function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * Verificación en dos pasos en Mi cuenta: configurarla (contraseña → clave para la app → primer
 * código → códigos de recuperación) y quitarla (contraseña y un código). La cuenta es global, así
 * que vale en el panel central y en todas las comunidades.
 *
 * No se pinta el código QR: haría falta una librería (no se añaden dependencias) o un servicio de
 * fuera que vería la clave. Se ofrece la clave para escribirla y el enlace otpauth://, que en el
 * móvil abre directamente la app.
 */
export function TwoFactorSection() {
  const [status, setStatus] = useState<Status | undefined>();
  const [step, setStep] = useState<'idle' | 'password' | 'scan' | 'codes' | 'disable'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | undefined>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const load = useCallback(async () => {
    const result = await api<Status>('/account/two-factor');
    if (result.ok) setStatus(result.data);
    else setError(result.message);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function reset(next: typeof step = 'idle') {
    setStep(next);
    setPassword('');
    setCode('');
    setError(undefined);
  }

  async function startSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api<{ secret: string; uri: string }>('/account/two-factor/setup', { method: 'POST', body: { currentPassword: password } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSetup(result.data);
    reset('scan');
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api<{ recoveryCodes: string[] }>('/account/two-factor/enable', { method: 'POST', body: { code } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setRecoveryCodes(result.data.recoveryCodes);
    setSetup(undefined);
    reset('codes');
    await load();
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api('/account/two-factor/disable', { method: 'POST', body: { currentPassword: password, code } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    reset();
    setNotice('Verificación en dos pasos desactivada.');
    await load();
  }

  async function cancelSetup() {
    // La clave a medio configurar no cuenta al entrar, y se sustituye si se vuelve a empezar.
    setSetup(undefined);
    reset();
  }

  if (!status) {
    return (
      <section>
        <h2>Verificación en dos pasos</h2>
        {error ? <p className="error">{error}</p> : <p className="notice">Cargando…</p>}
      </section>
    );
  }

  return (
    <section>
      <h2>Verificación en dos pasos</h2>
      <div className="card form two-factor">
        {step === 'codes' ? (
          <>
            <p className="success">¡Activada! A partir de ahora, al entrar se pedirá también el código de tu app.</p>
            <p>
              <strong>Guarda estos códigos de recuperación</strong> en un sitio seguro (un gestor de contraseñas, o impresos). Cada uno sirve una
              vez para entrar si pierdes el móvil. <strong>No se volverán a mostrar.</strong>
            </p>
            <ul className="recovery-codes">
              {recoveryCodes.map((item) => (
                <li key={item}>
                  <code>{item}</code>
                </li>
              ))}
            </ul>
            <p>
              <button type="button" className="secondary" onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join('\n'))}>
                Copiar los códigos
              </button>{' '}
              <button type="button" onClick={() => setStep('idle')}>
                Ya los he guardado
              </button>
            </p>
          </>
        ) : status.enabled ? (
          <>
            <p>
              <span className="badge active">Activada</span> Al entrar se pide el código de tu app. Te quedan{' '}
              <strong>{status.recoveryCodesLeft}</strong> {status.recoveryCodesLeft === 1 ? 'código' : 'códigos'} de recuperación.
            </p>
            {status.recoveryCodesLeft <= 3 && (
              <p className="notice">Te quedan pocos códigos de recuperación: quítala y vuelve a activarla para tener otros 10.</p>
            )}
            {step === 'disable' ? (
              <form onSubmit={disable} className="form">
                <label>
                  Contraseña
                  <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
                <label>
                  Código de la app o de recuperación
                  <input autoComplete="one-time-code" required maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
                </label>
                {error && <p className="error">{error}</p>}
                <p>
                  <button type="submit" className="danger" disabled={busy}>
                    {busy ? 'Quitando…' : 'Quitar la verificación en dos pasos'}
                  </button>{' '}
                  <button type="button" className="secondary" onClick={() => reset()}>
                    Cancelar
                  </button>
                </p>
              </form>
            ) : (
              <p>
                <button type="button" className="secondary" onClick={() => reset('disable')}>
                  Quitarla…
                </button>
              </p>
            )}
          </>
        ) : step === 'scan' && setup ? (
          <form onSubmit={confirm} className="form">
            <p>
              <strong>1.</strong> En tu app de verificación (Google Authenticator, Aegis, 1Password, Bitwarden…), añade una cuenta nueva con esta clave:
            </p>
            <p className="two-factor-secret">
              <code>{grouped(setup.secret)}</code>
            </p>
            <p className="muted small-text">
              Si estás en el móvil, puedes <a href={setup.uri}>abrirla directamente en la app</a>. Tipo: «basada en el tiempo».
            </p>
            <label>
              <span>
                <strong>2.</strong> Escribe el código de 6 cifras que te muestra la app
              </span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            {error && <p className="error">{error}</p>}
            <p>
              <button type="submit" disabled={busy}>
                {busy ? 'Comprobando…' : 'Activar'}
              </button>{' '}
              <button type="button" className="secondary" onClick={() => void cancelSetup()}>
                Cancelar
              </button>
            </p>
          </form>
        ) : step === 'password' ? (
          <form onSubmit={startSetup} className="form">
            <label>
              Tu contraseña, para empezar
              <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && <p className="error">{error}</p>}
            <p>
              <button type="submit" disabled={busy}>
                {busy ? 'Preparando…' : 'Continuar'}
              </button>{' '}
              <button type="button" className="secondary" onClick={() => reset()}>
                Cancelar
              </button>
            </p>
          </form>
        ) : (
          <>
            <p className="muted">
              Además de la contraseña, al entrar se pedirá un código de 6 cifras de una app en tu móvil. Así, aunque alguien sepa tu contraseña, no
              podrá entrar. Muy recomendable para las cuentas que administran.
            </p>
            {notice && <p className="success">{notice}</p>}
            <p>
              <button type="button" onClick={() => reset('password')}>
                Configurar
              </button>
            </p>
          </>
        )}
      </div>
    </section>
  );
}

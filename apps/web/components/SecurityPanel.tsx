'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type BlockEntry, type LoginFailureReason, type LoginFailureSummary } from '../lib/api';
import { formatDate } from '../lib/format';

/**
 * Panel central › Seguridad: los inicios de sesión fallidos recientes (por IP y por correo) y la
 * lista negra de IPs y correos. Solo la propietaria.
 */

type View = 'intentos' | 'lista';

const PERIODS: [number, string][] = [
  [24, 'Últimas 24 horas'],
  [24 * 7, 'Últimos 7 días'],
  [24 * 30, 'Últimos 30 días'],
];

const EXPIRY: [string, string][] = [
  ['', 'No caduca'],
  ['1', '1 día'],
  ['7', '7 días'],
  ['30', '30 días'],
  ['90', '90 días'],
  ['365', '1 año'],
];

const REASONS: Record<LoginFailureReason, string> = {
  password: 'contraseña incorrecta',
  unknown: 'correo sin cuenta',
  two_factor: 'código de verificación incorrecto',
  disabled: 'cuenta suspendida',
  blocked: 'en la lista negra',
};

export function SecurityPanel({ onOpenAccount, onChanged }: { onOpenAccount: (userId: string) => void; onChanged: () => void }) {
  const [view, setView] = useState<View>('intentos');
  const [hours, setHours] = useState(24);
  const [failures, setFailures] = useState<LoginFailureSummary | undefined>();
  const [entries, setEntries] = useState<BlockEntry[] | undefined>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [kind, setKind] = useState<'ip' | 'email'>('ip');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);

  const loadFailures = useCallback(async (period: number) => {
    const result = await api<LoginFailureSummary>(`/platform/login-failures?hours=${period}`);
    if (result.ok) setFailures(result.data);
    else setError(result.message);
  }, []);

  const loadEntries = useCallback(async () => {
    const result = await api<{ entries: BlockEntry[] }>('/platform/blocklist');
    if (result.ok) setEntries(result.data.entries);
    else setError(result.message);
  }, []);

  useEffect(() => {
    void loadFailures(hours);
  }, [hours, loadFailures]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  async function block(input: { kind: 'ip' | 'email'; value: string; reason: string; expiresInDays: number | null }): Promise<boolean> {
    setError('');
    setNotice('');
    const result = await api<{ entry: BlockEntry }>('/platform/blocklist', { method: 'POST', body: input });
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    setNotice(`«${result.data.entry.value}» está en la lista negra.`);
    await loadEntries();
    onChanged();
    return true;
  }

  async function addFromForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const ok = await block({ kind, value, reason, expiresInDays: expiry ? Number(expiry) : null });
    setBusy(false);
    if (ok) {
      setValue('');
      setReason('');
    }
  }

  async function blockIp(ip: string) {
    const why = window.prompt(`¿Bloquear la IP ${ip}? Motivo (opcional):`, 'Intentos de inicio de sesión fallidos');
    if (why === null) return;
    await block({ kind: 'ip', value: ip, reason: why, expiresInDays: 30 });
  }

  async function remove(entry: BlockEntry) {
    if (!window.confirm(`¿Quitar «${entry.value}» de la lista negra?`)) return;
    setError('');
    setNotice('');
    const result = await api(`/platform/blocklist/${entry.id}`, { method: 'DELETE' });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    await loadEntries();
    onChanged();
  }

  const blockedValues = new Set((entries ?? []).filter((entry) => isActive(entry)).map((entry) => entry.value));

  return (
    <section>
      <h2>Seguridad</h2>
      <nav className="explorer-tabs" aria-label="Seguridad">
        {(
          [
            ['intentos', failures && failures.total > 0 ? `Inicios de sesión fallidos (${failures.total})` : 'Inicios de sesión fallidos'],
            ['lista', entries && entries.length > 0 ? `Lista negra (${entries.length})` : 'Lista negra'],
          ] as [View, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={view === key ? 'small' : 'secondary small'}
            aria-pressed={view === key}
            onClick={() => setView(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && <p className="error">{error}</p>}
      {notice && <p className="success">{notice}</p>}

      {view === 'intentos' && (
        <>
          <p>
            <label>
              Periodo{' '}
              <select value={hours} onChange={(event) => setHours(Number(event.target.value))}>
                {PERIODS.map(([period, label]) => (
                  <option key={period} value={period}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </p>
          <p className="muted">
            Se guardan 30 días. A una cuenta con varios intentos fallidos seguidos le llega un aviso por correo (si el envío de correos está
            configurado).
          </p>
          {!failures ? (
            <p className="muted">Cargando…</p>
          ) : failures.total === 0 ? (
            <p className="muted">Ningún inicio de sesión fallido en este periodo.</p>
          ) : (
            <>
              <h3>Por IP</h3>
              <div className="card table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>IP</th>
                      <th>Intentos</th>
                      <th>Correos distintos</th>
                      <th>Último</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {failures.byIp.map((row) => (
                      <tr key={row.ip}>
                        <td>
                          <code>{row.ip || '—'}</code>
                        </td>
                        <td>{row.attempts}</td>
                        <td>{row.emails}</td>
                        <td>{formatDate(row.lastAt)}</td>
                        <td className="actions">
                          {blockedValues.has(row.ip) ? (
                            <span className="badge suspended">Bloqueada</span>
                          ) : (
                            row.ip &&
                            row.ip !== 'desconocida' && (
                              <button type="button" className="danger small" onClick={() => blockIp(row.ip)}>
                                Bloquear
                              </button>
                            )
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h3>Por correo</h3>
              <div className="card table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Correo</th>
                      <th>Intentos</th>
                      <th>IPs distintas</th>
                      <th>Último</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {failures.byEmail.map((row) => (
                      <tr key={row.email}>
                        <td>{row.email}</td>
                        <td>{row.attempts}</td>
                        <td>{row.ips}</td>
                        <td>{formatDate(row.lastAt)}</td>
                        <td className="actions">
                          {row.userId ? (
                            <button type="button" className="secondary small" onClick={() => onOpenAccount(row.userId!)}>
                              Ver cuenta
                            </button>
                          ) : (
                            <span className="muted">sin cuenta</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details>
                <summary>Últimos intentos</summary>
                <ul className="plain-list">
                  {failures.recent.map((row) => (
                    <li key={row.id}>
                      {formatDate(row.createdAt)} — {row.email} desde <code>{row.ip || '—'}</code> en{' '}
                      {row.communitySlug ? <code>{row.communitySlug}</code> : 'el panel central'}: {REASONS[row.reason]}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </>
      )}

      {view === 'lista' && (
        <>
          <p className="muted">
            Lo que esté en la lista no puede registrarse ni iniciar sesión en ninguna comunidad ni en el panel central. Las cuentas
            propietarias siempre pueden entrar. Los cambios tardan como mucho 30 segundos en llegar a todos los servidores.
          </p>
          <form className="card form" onSubmit={addFromForm}>
            <label>
              Tipo
              <select value={kind} onChange={(event) => setKind(event.target.value === 'email' ? 'email' : 'ip')}>
                <option value="ip">IP o rango</option>
                <option value="email">Correo o dominio</option>
              </select>
            </label>
            <label>
              {kind === 'ip' ? 'IP o rango (por ejemplo 203.0.113.7 o 203.0.113.0/24)' : 'Correo o dominio (por ejemplo spam@ejemplo.com o @ejemplo.com)'}
              <input required maxLength={254} value={value} onChange={(event) => setValue(event.target.value)} />
            </label>
            <label>
              Motivo <span className="muted">(opcional, solo lo ves tú)</span>
              <input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <label>
              Caduca
              <select value={expiry} onChange={(event) => setExpiry(event.target.value)}>
                {EXPIRY.map(([days, label]) => (
                  <option key={days} value={days}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={busy}>
              {busy ? 'Añadiendo…' : 'Añadir a la lista negra'}
            </button>
          </form>
          {!entries ? (
            <p className="muted">Cargando…</p>
          ) : entries.length === 0 ? (
            <p className="muted">La lista negra está vacía.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Qué</th>
                    <th>Motivo</th>
                    <th>Añadida</th>
                    <th>Caduca</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>
                        <code>{entry.value}</code> <span className="muted">({entry.kind === 'ip' ? 'IP' : 'correo'})</span>
                      </td>
                      <td>{entry.reason || <span className="muted">—</span>}</td>
                      <td>
                        {formatDate(entry.createdAt)}
                        {entry.createdByEmail && <span className="muted"> por {entry.createdByEmail}</span>}
                      </td>
                      <td>
                        {entry.expiresAt === null ? (
                          'Nunca'
                        ) : isActive(entry) ? (
                          formatDate(entry.expiresAt)
                        ) : (
                          <span className="badge neutral">Caducada</span>
                        )}
                      </td>
                      <td className="actions">
                        <button type="button" className="secondary small" onClick={() => remove(entry)}>
                          Quitar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function isActive(entry: BlockEntry): boolean {
  return entry.expiresAt === null || new Date(entry.expiresAt).getTime() > Date.now();
}

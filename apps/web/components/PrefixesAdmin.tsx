'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, type TopicPrefix } from '../lib/api';
import { PrefixBadge } from './PrefixBadge';

/** Prefijos de tema de la comunidad (solo administradores): crear, cambiar y borrar. */
export function PrefixesAdmin() {
  const [prefixes, setPrefixes] = useState<TopicPrefix[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#4f7f63');
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await api<{ prefixes: TopicPrefix[] }>('/prefixes');
    if (!result.ok) return setError(result.message);
    setPrefixes(result.data.prefixes);
  }

  useEffect(() => {
    void load();
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api('/prefixes', { method: 'POST', body: { name, color, position: prefixes?.length ?? 0 } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setName('');
    await load();
  }

  async function update(prefix: TopicPrefix, changes: Partial<Pick<TopicPrefix, 'name' | 'color' | 'position'>>) {
    setError(undefined);
    const result = await api(`/prefixes/${prefix.id}`, { method: 'PATCH', body: changes });
    if (!result.ok) return setError(result.message);
    await load();
  }

  /** Sube un puesto: se renumeran todos (0, 1, 2…) con este y el anterior intercambiados. */
  async function moveUp(index: number) {
    if (!prefixes || index === 0) return;
    const order = [...prefixes];
    [order[index - 1], order[index]] = [order[index]!, order[index - 1]!];
    setError(undefined);
    for (const [position, prefix] of order.entries()) {
      if (prefix.position === position) continue;
      const result = await api(`/prefixes/${prefix.id}`, { method: 'PATCH', body: { position } });
      if (!result.ok) return setError(result.message);
    }
    await load();
  }

  async function remove(prefix: TopicPrefix) {
    if (!window.confirm(`¿Borrar el prefijo «${prefix.name}»? Los temas que lo llevan se quedarán sin prefijo.`)) return;
    const result = await api(`/prefixes/${prefix.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    await load();
  }

  return (
    <>
      <h2 className="page-title">Prefijos de tema</h2>
      <p className="muted">
        Etiquetas como [Abierta], [Privada] o [Trama] que se eligen al crear un tema y sirven para filtrar los foros.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="card">
        {!prefixes && <p className="notice">Cargando…</p>}
        {prefixes?.length === 0 && <p className="notice">Todavía no hay prefijos.</p>}
        {prefixes && prefixes.length > 0 && (
          <ul className="notice-list">
            {prefixes.map((prefix, index) => (
              <li key={prefix.id} className="notice-item">
                <PrefixBadge name={prefix.name} color={prefix.color} />
                <input
                  type="color"
                  aria-label={`Color de ${prefix.name}`}
                  defaultValue={prefix.color}
                  onBlur={(e) => e.target.value !== prefix.color && void update(prefix, { color: e.target.value })}
                />
                <button
                  type="button"
                  className="secondary small"
                  onClick={() => {
                    const next = window.prompt('Nuevo nombre', prefix.name);
                    if (next && next.trim() && next !== prefix.name) void update(prefix, { name: next.trim() });
                  }}
                >
                  Renombrar
                </button>
                <button type="button" className="secondary small" disabled={index === 0} onClick={() => void moveUp(index)}>
                  Subir
                </button>
                <button type="button" className="secondary small" onClick={() => void remove(prefix)}>
                  Borrar
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <h2>Nuevo prefijo</h2>
      <form className="card form" onSubmit={create}>
        <label>
          Nombre
          <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Abierta" />
        </label>
        <label>
          Color
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <p>
          Vista previa: <PrefixBadge name={name || 'Prefijo'} color={color} />
        </p>
        <button type="submit" disabled={busy}>
          {busy ? 'Creando…' : 'Crear prefijo'}
        </button>
      </form>
    </>
  );
}

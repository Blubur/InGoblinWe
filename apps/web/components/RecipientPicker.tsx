'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

export interface Recipient {
  userId: string;
  displayName: string;
}

/** Miembros a los que se puede escribir (todos menos uno mismo), pedidos una vez por página. */
export function useRecipients(): { members: Recipient[] | undefined; error?: string } {
  const [members, setMembers] = useState<Recipient[] | undefined>();
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    void api<{ members: Recipient[] }>('/conversations/recipients').then((result) => {
      if (result.ok) setMembers(result.data.members);
      else setError(result.message);
    });
  }, []);
  return { members, error };
}

/**
 * Elegir personas por nombre: se escribe, salen las que coinciden y se añaden con un clic.
 * Las elegidas se ven como etiquetas que se quitan con ×. exclude: quienes ya están (no salen).
 */
export function RecipientPicker({
  members,
  value,
  onChange,
  max,
  exclude = [],
  disabled,
}: {
  members: Recipient[];
  value: string[];
  onChange: (ids: string[]) => void;
  max: number;
  exclude?: string[];
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');
  const byId = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const q = query.trim().toLowerCase();
  const matches = q
    ? members
        .filter((m) => !value.includes(m.userId) && !exclude.includes(m.userId) && m.displayName.toLowerCase().includes(q))
        .slice(0, 8)
    : [];
  const full = value.length >= max;

  function add(id: string) {
    if (full) return;
    onChange([...value, id]);
    setQuery('');
  }

  return (
    <div className="recipient-picker">
      {value.length > 0 && (
        <ul className="recipient-chips">
          {value.map((id) => (
            <li key={id} className="recipient-chip">
              {byId.get(id)?.displayName ?? 'Miembro'}
              <button
                type="button"
                className="link-button"
                aria-label={`Quitar a ${byId.get(id)?.displayName ?? 'este miembro'}`}
                onClick={() => onChange(value.filter((v) => v !== id))}
                disabled={disabled}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (matches[0]) add(matches[0].userId);
          }
        }}
        placeholder={full ? `Como mucho ${max}` : 'Escribe un nombre…'}
        disabled={disabled || full}
        aria-label="Buscar miembros"
      />
      {matches.length > 0 && (
        <ul className="recipient-matches">
          {matches.map((m) => (
            <li key={m.userId}>
              <button type="button" className="link-button" onClick={() => add(m.userId)}>
                {m.displayName}
              </button>
            </li>
          ))}
        </ul>
      )}
      {q && matches.length === 0 && <p className="muted small-text">Nadie con ese nombre.</p>}
    </div>
  );
}

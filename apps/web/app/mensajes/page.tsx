'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CommunityShell, type Session } from '../../components/CommunityShell';
import { api, type Conversation } from '../../lib/api';
import { formatDate, otherNames } from '../../lib/format';

const PAGE = 20;

export default function MessagesPage() {
  return <CommunityShell>{(session) => <Conversations session={session} />}</CommunityShell>;
}

function Conversations({ session }: { session: Session }) {
  const [items, setItems] = useState<Conversation[] | undefined>();
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | undefined>();

  async function load(offset: number) {
    const result = await api<{ conversations: Conversation[]; total: number }>(
      `/conversations?limit=${PAGE}&offset=${offset}`,
    );
    if (!result.ok) return setError(result.message);
    setItems((current) => (offset === 0 ? result.data.conversations : [...(current ?? []), ...result.data.conversations]));
    setTotal(result.data.total);
  }

  useEffect(() => {
    void load(0);
  }, []);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Mensajes'}
      </p>
      <h2 className="page-title">Mensajes privados</h2>
      <p className="muted">
        Conversaciones con otros miembros de esta comunidad, de 2 a 20 personas. Solo las ven quienes participan.
      </p>
      <p>
        <Link href="/mensajes/nueva" className="button-link">
          Nueva conversación
        </Link>
      </p>
      {error && <p className="error">{error}</p>}
      <div className="card forum-card">
        {!items && !error && <p className="notice">Cargando…</p>}
        {items?.length === 0 && <p className="notice">Todavía no tienes conversaciones.</p>}
        {items && items.length > 0 && (
          <ul className="forum-list">
            {items.map((item) => (
              <li key={item.id} className={item.unread ? 'forum-row unread' : 'forum-row'}>
                <div>
                  {item.unread && <span className="unread-dot" title="Mensajes sin leer" aria-label="Mensajes sin leer" />}
                  <Link href={`/mensajes/${item.id}`} className="topic-title">
                    {item.subject}
                  </Link>
                  <p className="muted">Con {otherNames(item, session.id)}</p>
                </div>
                <span className="muted count">{formatDate(item.lastMessageAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {items && items.length < total && (
        <p>
          <button type="button" className="secondary" onClick={() => void load(items.length)}>
            Cargar más
          </button>
        </p>
      )}
    </>
  );
}

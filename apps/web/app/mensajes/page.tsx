'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { CommunityShell, type Session } from '../../components/CommunityShell';
import { TemplatePage } from '../../components/CommunityCustomization';
import { api, type Conversation } from '../../lib/api';
import { formatDate, otherNames } from '../../lib/format';
import { userHref, useShortLinks } from '../../lib/shortLinks';

const PAGE = 20;

export default function MessagesPage() {
  return <CommunityShell>{(session) => <Conversations session={session} />}</CommunityShell>;
}

function Conversations({ session }: { session: Session }) {
  const shortLinks = useShortLinks();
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

  // Datos de la plantilla templates/privados.html (los mismos que pinta el diseño original).
  const templateData = useMemo(
    () => ({
      conversaciones: (items ?? []).map((item) => ({
        id: item.id,
        asunto: item.subject,
        url: `/mensajes/${item.id}`,
        sin_leer: item.unread,
        con: otherNames(item, session.id),
        participantes: item.participants.map((p) => ({ nombre: p.displayName, url: userHref(p.userId) })),
        ultimo_mensaje: item.lastMessageAt,
      })),
      nueva_url: '/mensajes/nueva',
    }),
    [items, session.id, shortLinks],
  );

  const moreButton =
    items && items.length < total ? (
      <p>
        <button type="button" className="secondary" onClick={() => void load(items.length)}>
          Cargar más
        </button>
      </p>
    ) : null;

  if (items === undefined) {
    return error ? <p className="error">{error}</p> : <p className="notice">Cargando…</p>;
  }

  const fallback = (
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
      <div className="card forum-card">
        {items.length === 0 && <p className="notice">Todavía no tienes conversaciones.</p>}
        {items.length > 0 && (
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
      {moreButton}
    </>
  );

  return (
    <>
      {error && <p className="error">{error}</p>}
      <TemplatePage name="privados" data={templateData} components={{ cargar_mas: () => moreButton }} fallback={fallback} />
    </>
  );
}

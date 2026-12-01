'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CommunityShell, refreshNotificationCount } from '../../components/CommunityShell';
import { api, type AppNotification } from '../../lib/api';
import { authorLabel, formatDate } from '../../lib/format';

const PAGE = 30;

const TEXT: Record<AppNotification['kind'], string> = {
  reply: 'respondió en',
  mention: 'te mencionó en',
  quote: 'te citó en',
  private_message: 'te escribió en',
};

export default function NotificationsPage() {
  return <CommunityShell>{() => <Notifications />}</CommunityShell>;
}

function Notifications() {
  const router = useRouter();
  const [items, setItems] = useState<AppNotification[] | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function load(offset: number) {
    const result = await api<{ notifications: AppNotification[] }>(`/notifications?limit=${PAGE}&offset=${offset}`);
    if (!result.ok) return setError(result.message);
    setItems((current) => (offset === 0 ? result.data.notifications : [...(current ?? []), ...result.data.notifications]));
    setHasMore(result.data.notifications.length === PAGE);
  }

  useEffect(() => {
    void load(0);
  }, []);

  async function open(item: AppNotification) {
    if (!item.readAt) {
      await api(`/notifications/${item.id}/read`, { method: 'POST' });
      refreshNotificationCount();
    }
    if (item.kind === 'private_message') router.push(`/mensajes/${item.conversationId}#mensaje-${item.messageId}`);
    else router.push(`/topics/${item.topicId}#post-${item.postId}`);
  }

  async function markAll() {
    const result = await api('/notifications/read-all', { method: 'POST' });
    if (!result.ok) return setError(result.message);
    setItems((current) => current?.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })));
    refreshNotificationCount();
  }

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › Avisos'}
      </p>
      <h2 className="page-title">Avisos</h2>
      <p className="muted">
        Respuestas en los temas que sigues, menciones con @tu nombre, citas de tus mensajes y mensajes privados nuevos. Sigues los temas en los que
        escribes; puedes dejar de seguirlos desde el propio tema.
      </p>
      {error && <p className="error">{error}</p>}
      {items?.some((item) => !item.readAt) && (
        <p>
          <button type="button" className="secondary small" onClick={markAll}>
            Marcar todos como leídos
          </button>
        </p>
      )}
      <div className="card">
        {!items && !error && <p className="notice">Cargando…</p>}
        {items?.length === 0 && <p className="notice">No tienes avisos.</p>}
        {items && items.length > 0 && (
          <ul className="notice-list">
            {items.map((item) => (
              <li key={item.id} className={item.readAt ? 'notice-item' : 'notice-item unread'}>
                {!item.readAt && <span className="unread-dot" aria-label="Sin leer" />}
                <span>
                  <strong>{authorLabel(item.actorName)}</strong> {TEXT[item.kind]}{' '}
                  <button type="button" className="link-button" onClick={() => void open(item)}>
                    {item.kind === 'private_message' ? `«${item.conversationSubject}» (privado)` : item.topicTitle}
                  </button>
                </span>
                <span className="muted">{formatDate(item.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {hasMore && (
        <p>
          <button type="button" className="secondary" onClick={() => void load(items?.length ?? 0)}>
            Cargar más
          </button>
        </p>
      )}
    </>
  );
}

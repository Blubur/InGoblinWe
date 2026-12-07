'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { CommunityShell, refreshNotificationCount } from '../../components/CommunityShell';
import { componentSlot, TemplatePage } from '../../components/CommunityCustomization';
import { api, type AppNotification } from '../../lib/api';
import { authorLabel, formatDate } from '../../lib/format';
import { userHref, useShortLinks } from '../../lib/shortLinks';

const PAGE = 30;

const TEXT: Record<AppNotification['kind'], string> = {
  reply: 'respondió en',
  mention: 'te mencionó en',
  quote: 'te citó en',
  private_message: 'te escribió en',
  report: '',
  moderation: '',
  inventory: '',
  library: '',
};

/** Tipo de aviso para las plantillas (en español). */
const KIND: Record<AppNotification['kind'], string> = {
  reply: 'respuesta',
  mention: 'mencion',
  quote: 'cita',
  private_message: 'privado',
  report: 'reporte',
  moderation: 'moderacion',
  inventory: 'inventario',
  library: 'biblioteca',
};

/** Avisos de moderación e inventario: llevan su propio texto (detalle) en vez de «autor hizo algo en…». */
function isModerationNotice(item: AppNotification): boolean {
  return item.kind === 'report' || item.kind === 'moderation' || item.kind === 'inventory' || item.kind === 'library';
}

function targetUrl(item: AppNotification): string {
  if (item.kind === 'report') return '/moderacion';
  if (item.kind === 'inventory') return '/inventario';
  if (item.kind === 'library') return '/admin/biblioteca';
  // Sanción o advertencia: no lleva a ningún sitio (abrirlo solo lo marca como leído).
  if (item.kind === 'moderation') return '';
  return item.kind === 'private_message' ? `/mensajes/${item.conversationId}#mensaje-${item.messageId}` : `/topics/${item.topicId}#post-${item.postId}`;
}

function targetTitle(item: AppNotification): string {
  if (item.kind === 'report') return 'Ver los reportes';
  if (item.kind === 'inventory') return 'Ver mi inventario';
  if (item.kind === 'library') return 'Ir a la biblioteca';
  if (item.kind === 'moderation') return item.readAt ? 'Leído' : 'Entendido';
  return item.kind === 'private_message' ? `«${item.conversationSubject}» (privado)` : (item.topicTitle ?? '');
}

export default function NotificationsPage() {
  return <CommunityShell>{() => <Notifications />}</CommunityShell>;
}

function Notifications() {
  const router = useRouter();
  const shortLinks = useShortLinks();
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
    const url = targetUrl(item);
    if (url) return router.push(url);
    const readAt = item.readAt ?? new Date().toISOString();
    setItems((current) => current?.map((candidate) => (candidate.id === item.id ? { ...candidate, readAt } : candidate)));
  }

  async function markAll() {
    const result = await api('/notifications/read-all', { method: 'POST' });
    if (!result.ok) return setError(result.message);
    setItems((current) => current?.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })));
    refreshNotificationCount();
  }

  // Datos de la plantilla templates/avisos.html (los mismos que pinta el diseño original).
  const templateData = useMemo(
    () => ({
      avisos: (items ?? []).map((item) => ({
        id: item.id,
        tipo: KIND[item.kind],
        texto: TEXT[item.kind],
        autor: authorLabel(item.actorName),
        autor_url: item.actorId ? userHref(item.actorId) : '',
        titulo: targetTitle(item),
        url: targetUrl(item),
        detalle: isModerationNotice(item) ? (item.details ?? '') : '',
        sin_leer: !item.readAt,
        fecha: item.createdAt,
        enlace: componentSlot('enlace', { id: item.id }, true),
      })),
      hay_sin_leer: Boolean(items?.some((item) => !item.readAt)),
    }),
    [items, shortLinks],
  );

  // Partes interactivas: las usan el diseño original y los {{ componentes.x }} de la plantilla.
  const openButton = (item: AppNotification) =>
    item.kind === 'moderation' && item.readAt ? null : (
      <button type="button" className="link-button" onClick={() => void open(item)}>
        {targetTitle(item)}
      </button>
    );
  const markAllButton = items?.some((item) => !item.readAt) ? (
    <p>
      <button type="button" className="secondary small" onClick={markAll}>
        Marcar todos como leídos
      </button>
    </p>
  ) : null;
  const moreButton = hasMore ? (
    <p>
      <button type="button" className="secondary" onClick={() => void load(items?.length ?? 0)}>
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
        {' › Avisos'}
      </p>
      <h2 className="page-title">Avisos</h2>
      <p className="muted">
        Respuestas en los temas que sigues, menciones con @tu nombre, citas de tus mensajes, mensajes privados nuevos, artículos recibidos y avisos de moderación.
        Sigues los temas en los que escribes; puedes dejar de seguirlos desde el propio tema.
      </p>
      {markAllButton}
      <div className="card">
        {items.length === 0 && <p className="notice">No tienes avisos.</p>}
        {items.length > 0 && (
          <ul className="notice-list">
            {items.map((item) => (
              <li key={item.id} className={item.readAt ? 'notice-item' : 'notice-item unread'}>
                {!item.readAt && <span className="unread-dot" aria-label="Sin leer" />}
                {isModerationNotice(item) ? (
                  <span>
                    {item.kind === 'inventory' && item.actorId && <strong>{authorLabel(item.actorName)} </strong>}
                    {item.details} {openButton(item)}
                  </span>
                ) : (
                  <span>
                    <strong>{authorLabel(item.actorName)}</strong> {TEXT[item.kind]} {openButton(item)}
                  </span>
                )}
                <span className="muted">{formatDate(item.createdAt)}</span>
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
      <TemplatePage
        name="avisos"
        data={templateData}
        components={{
          enlace: (attrs) => {
            const item = items.find((candidate) => candidate.id === attrs.id);
            return item ? openButton(item) : null;
          },
          marcar_leidos: () => markAllButton,
          cargar_mas: () => moreButton,
        }}
        fallback={fallback}
      />
    </>
  );
}

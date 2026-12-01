'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell, refreshMessageCount, type Session } from '../../../components/CommunityShell';
import { componentSlot, TemplatePage } from '../../../components/CommunityCustomization';
import { Pager } from '../../../components/Pager';
import { PostBody } from '../../../components/PostBody';
import { PostEditor } from '../../../components/PostEditor';
import { ReportButton } from '../../../components/moderation/ReportButton';
import { RecipientPicker, useRecipients } from '../../../components/RecipientPicker';
import { DraftNotice, useDraft } from '../../../components/useDraft';
import { api, MAX_PARTICIPANTS, type ConversationDetail, type PrivateMessage } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';
import { userHref, useShortLinks } from '../../../lib/shortLinks';

const PAGE = 20;

/** Lleva al elemento con ese id en cuanto exista (como mucho, ~1 segundo). */
function scrollWhenReady(id: string, tries = 60) {
  window.requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (target) target.scrollIntoView({ block: 'start' });
    else if (tries > 0) scrollWhenReady(id, tries - 1);
  });
}

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <ConversationView conversationId={id} session={session} />}</CommunityShell>;
}

function ConversationView({ conversationId, session }: { conversationId: string; session: Session }) {
  const shortLinks = useShortLinks();
  const [conversation, setConversation] = useState<ConversationDetail | undefined>();
  const [messages, setMessages] = useState<PrivateMessage[]>([]);
  const [page, setPage] = useState(1);
  const [loadingPage, setLoadingPage] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | undefined>();
  const draft = useDraft(`privado:${conversationId}`, body, setBody);

  const totalPages = Math.max(1, Math.ceil((conversation?.messageCount ?? 1) / PAGE));

  /** Carga una página; al ver la última, la conversación queda leída. */
  const loadPage = useCallback(
    async (number: number, total: number, hash = '') => {
      setLoadingPage(true);
      const result = await api<{ messages: PrivateMessage[] }>(
        `/conversations/${conversationId}/messages?limit=${PAGE}&offset=${(number - 1) * PAGE}`,
      );
      setLoadingPage(false);
      if (!result.ok) return setError(result.message);
      setMessages(result.data.messages);
      setPage(number);
      if (number >= total) {
        void api(`/conversations/${conversationId}/read`, { method: 'POST' }).then(() => refreshMessageCount());
      }
      // Con plantilla, los mensajes tardan un poco en estar en la página: se reintenta unos frames.
      if (hash) scrollWhenReady(hash.slice(1));
    },
    [conversationId],
  );

  // Al entrar se abre la última página (lo más reciente), que es donde llevan los avisos.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ conversation: ConversationDetail }>(`/conversations/${conversationId}`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setConversation(result.data.conversation);
      const total = Math.max(1, Math.ceil(result.data.conversation.messageCount / PAGE));
      const hash = window.location.hash.startsWith('#mensaje-') ? window.location.hash : '';
      await loadPage(total, total, hash);
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, loadPage]);

  async function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(undefined);
    const result = await api<{ message: PrivateMessage }>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: { body },
    });
    setBusy(false);
    if (!result.ok) return setFormError(result.message);
    draft.clear();
    setBody('');
    const count = (conversation?.messageCount ?? 0) + 1;
    const total = Math.max(1, Math.ceil(count / PAGE));
    setConversation((current) => (current ? { ...current, messageCount: count } : current));
    await loadPage(total, total, `#mensaje-${result.data.message.id}`);
  }

  // Datos de la plantilla templates/conversacion.html (los mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!conversation) return {};
    return {
      conversacion: {
        id: conversation.id,
        asunto: conversation.subject,
        url: `/mensajes/${conversation.id}`,
        puede_anadir: conversation.canAddParticipants,
        mensajes_total: conversation.messageCount,
        participantes: conversation.participants.map((p) => ({ nombre: p.displayName, url: userHref(p.userId), avatar_url: p.avatarUrl })),
      },
      mensajes: messages.map((message) => ({
        id: message.id,
        autor: authorLabel(message.authorName),
        autor_url: message.authorId ? userHref(message.authorId) : '',
        avatar_url: message.authorAvatarUrl,
        fecha: message.createdAt,
        firma: message.signature,
        avatar: componentSlot('avatar', { id: message.id }, true),
        cuerpo: componentSlot('cuerpo', { id: message.id }),
        reportar: message.authorId !== session.id ? componentSlot('reportar', { id: message.id }) : null,
      })),
      pagina_actual: page,
      total_paginas: totalPages,
    };
  }, [conversation, messages, page, totalPages, session.id, shortLinks]);

  if (error) {
    return (
      <>
        <p className="crumbs">
          <Link href="/">Inicio</Link>
          {' › '}
          <Link href="/mensajes">Mensajes</Link>
        </p>
        <p className="error">{error}</p>
      </>
    );
  }
  if (!conversation) return <p className="notice">Cargando…</p>;

  // Partes interactivas: las usan el diseño original y los {{ componentes.x }} de la plantilla.
  const avatarOf = (message: PrivateMessage) => <Avatar name={message.authorName} url={message.authorAvatarUrl} size="sm" />;
  // HTML ya limpio por la API (sin scripts).
  const bodyOf = (message: PrivateMessage) => <PostBody html={message.body} />;
  // Reportar un mensaje ajeno: los moderadores solo verán un fragmento.
  const reportOf = (message: PrivateMessage) =>
    message.authorId !== session.id ? <ReportButton target={{ kind: 'privado', messageId: message.id }} /> : null;
  const participants = <Participants conversation={conversation} onChanged={setConversation} />;
  const pager = <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n, totalPages)} />;
  const replyForm = (
    <>
      <form className="card form" onSubmit={reply}>
        <div className="field">
          <span>Mensaje</span>
          <PostEditor value={body} onChange={setBody} disabled={busy} mentions={false} />
        </div>
        <DraftNotice draft={draft} />
        {formError && <p className="error">{formError}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Enviando…' : 'Enviar'}
        </button>
      </form>
      <p className="muted small-text">Escribes como {session.displayName} (en los privados no se usan personajes).</p>
    </>
  );
  const byId = (attrs: Record<string, string>) => messages.find((message) => message.id === attrs.id);

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href="/mensajes">Mensajes</Link>
        {' › '}
        {conversation.subject}
      </p>
      <h2 className="page-title">{conversation.subject}</h2>
      {participants}

      {pager}
      {messages.map((message) => (
        <article key={message.id} id={`mensaje-${message.id}`} className="card post pm-message">
          <p className="post-meta">
            {avatarOf(message)}
            {message.authorId ? (
              <Link href={userHref(message.authorId)}>
                <strong>{authorLabel(message.authorName)}</strong>
              </Link>
            ) : (
              <strong>{authorLabel(message.authorName)}</strong>
            )}
            <span className="muted">{formatDate(message.createdAt)}</span>
          </p>
          {bodyOf(message)}
          {message.signature && <p className="post-signature">{message.signature}</p>}
          {reportOf(message)}
        </article>
      ))}
      {pager}

      <h2 id="responder">Responder</h2>
      {replyForm}
    </>
  );

  return (
    <TemplatePage
      name="conversacion"
      data={templateData}
      components={{
        participantes: () => participants,
        paginacion: () => pager,
        responder: () => replyForm,
        avatar: (attrs) => {
          const message = byId(attrs);
          return message ? avatarOf(message) : null;
        },
        cuerpo: (attrs) => {
          const message = byId(attrs);
          return message ? bodyOf(message) : null;
        },
        reportar: (attrs) => {
          const message = byId(attrs);
          return message ? reportOf(message) : null;
        },
      }}
      fallback={fallback}
    />
  );
}

/** Quién participa y, para quien la empezó, añadir a más gente. */
function Participants({
  conversation,
  onChanged,
}: {
  conversation: ConversationDetail;
  onChanged: (conversation: ConversationDetail) => void;
}) {
  useShortLinks();
  const [adding, setAdding] = useState(false);
  return (
    <div className="card">
      <ul className="participants" aria-label="Participantes">
        <li className="muted">Participan:</li>
        {conversation.participants.map((p) => (
          <li key={p.userId}>
            <Avatar name={p.displayName} url={p.avatarUrl} size="sm" />
            <Link href={userHref(p.userId)}>{p.displayName}</Link>
          </li>
        ))}
        {conversation.canAddParticipants && !adding && (
          <li>
            <button type="button" className="secondary small" onClick={() => setAdding(true)}>
              Añadir personas
            </button>
          </li>
        )}
      </ul>
      {adding && (
        <AddParticipants
          conversation={conversation}
          onDone={(updated) => {
            if (updated) onChanged(updated);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function AddParticipants({
  conversation,
  onDone,
}: {
  conversation: ConversationDetail;
  onDone: (updated?: ConversationDetail) => void;
}) {
  const { members, error: membersError } = useRecipients();
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const room = MAX_PARTICIPANTS - conversation.participants.length;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chosen.length === 0) return onDone();
    setBusy(true);
    const result = await api<{ conversation: ConversationDetail }>(`/conversations/${conversation.id}/participants`, {
      method: 'POST',
      body: { userIds: chosen },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onDone(result.data.conversation);
  }

  return (
    <form className="form" onSubmit={save}>
      {membersError && <p className="error">{membersError}</p>}
      {members && (
        <RecipientPicker
          members={members}
          value={chosen}
          onChange={setChosen}
          max={room}
          exclude={conversation.participants.map((p) => p.userId)}
          disabled={busy}
        />
      )}
      <small className="muted">
        Podrán leer toda la conversación, también los mensajes anteriores. Caben {room} más.
      </small>
      {error && <p className="error">{error}</p>}
      <div className="row-actions">
        <button type="submit" className="small" disabled={busy}>
          Añadir
        </button>
        <button type="button" className="secondary small" onClick={() => onDone()} disabled={busy}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

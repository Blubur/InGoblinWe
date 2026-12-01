'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Avatar } from '../../../components/Avatar';
import { CommunityShell, refreshMessageCount, type Session } from '../../../components/CommunityShell';
import { Pager } from '../../../components/Pager';
import { PostBody } from '../../../components/PostBody';
import { PostEditor } from '../../../components/PostEditor';
import { RecipientPicker, useRecipients } from '../../../components/RecipientPicker';
import { DraftNotice, useDraft } from '../../../components/useDraft';
import { api, MAX_PARTICIPANTS, type ConversationDetail, type PrivateMessage } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';

const PAGE = 20;

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <ConversationView conversationId={id} session={session} />}</CommunityShell>;
}

function ConversationView({ conversationId, session }: { conversationId: string; session: Session }) {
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
      window.requestAnimationFrame(() => {
        const target = hash ? document.getElementById(hash.slice(1)) : null;
        if (target) target.scrollIntoView({ block: 'start' });
      });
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

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href="/mensajes">Mensajes</Link>
        {' › '}
        {conversation.subject}
      </p>
      <h2 className="page-title">{conversation.subject}</h2>
      <Participants conversation={conversation} onChanged={setConversation} />

      <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n, totalPages)} />
      {messages.map((message) => (
        <article key={message.id} id={`mensaje-${message.id}`} className="card post pm-message">
          <p className="post-meta">
            <Avatar name={message.authorName} url={message.authorAvatarUrl} size="sm" />
            {message.authorId ? (
              <Link href={`/users/${message.authorId}`}>
                <strong>{authorLabel(message.authorName)}</strong>
              </Link>
            ) : (
              <strong>{authorLabel(message.authorName)}</strong>
            )}
            <span className="muted">{formatDate(message.createdAt)}</span>
          </p>
          {/* HTML ya limpio por la API (sin scripts). */}
          <PostBody html={message.body} />
          {message.signature && <p className="post-signature">{message.signature}</p>}
        </article>
      ))}
      <Pager page={page} total={totalPages} busy={loadingPage} onGo={(n) => void loadPage(n, totalPages)} />

      <h2 id="responder">Responder</h2>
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
}

/** Quién participa y, para quien la empezó, añadir a más gente. */
function Participants({
  conversation,
  onChanged,
}: {
  conversation: ConversationDetail;
  onChanged: (conversation: ConversationDetail) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="card">
      <ul className="participants" aria-label="Participantes">
        <li className="muted">Participan:</li>
        {conversation.participants.map((p) => (
          <li key={p.userId}>
            <Avatar name={p.displayName} url={p.avatarUrl} size="sm" />
            <Link href={`/users/${p.userId}`}>{p.displayName}</Link>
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

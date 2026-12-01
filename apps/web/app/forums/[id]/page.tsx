'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AccessSelect } from '../../../components/AccessSelect';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type Forum, type Topic, type TopicPrefix } from '../../../lib/api';
import { PrefixBadge } from '../../../components/PrefixBadge';
import { CharacterPicker } from '../../../components/CharacterPicker';
import { EMPTY_POLL, PollBuilder, pollPayload, type PollDraft } from '../../../components/PollBuilder';
import { authorLabel, formatDate } from '../../../lib/format';
import { PostEditor } from '../../../components/PostEditor';
import { DraftNotice, useDraft } from '../../../components/useDraft';

/** Mensajes por página dentro de un tema (igual que en la página del tema). */
const POSTS_PER_PAGE = 20;

const PAGE = 30;

export default function ForumPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <ForumTopics forumId={id} session={session} />}</CommunityShell>;
}

function ForumTopics({ forumId, session }: { forumId: string; session: Session }) {
  const router = useRouter();
  const [forums, setForums] = useState<Forum[] | undefined>();
  const [topics, setTopics] = useState<Topic[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);

  const [prefixes, setPrefixes] = useState<TopicPrefix[]>([]);
  const [filter, setFilter] = useState<string | undefined>();
  const [prefixId, setPrefixId] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [poll, setPoll] = useState<PollDraft | undefined>();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [formError, setFormError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const titleDraft = useDraft(`new-topic-title:${forumId}`, title, setTitle);
  const bodyDraft = useDraft(`new-topic:${forumId}`, body, setBody);
  const [markingRead, setMarkingRead] = useState(false);

  async function markAllRead() {
    setMarkingRead(true);
    const result = await api('/read-all', { method: 'POST' });
    setMarkingRead(false);
    if (result.ok) setTopics((current) => current.map((topic) => ({ ...topic, unread: false })));
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [list, page, prefixList] = await Promise.all([
        api<{ forums: Forum[] }>('/forums'),
        api<{ topics: Topic[] }>(`/forums/${forumId}/topics?limit=${PAGE}${filter ? `&prefijo=${filter}` : ''}`),
        api<{ prefixes: TopicPrefix[] }>('/prefixes'),
      ]);
      if (cancelled) return;
      if (prefixList.ok) setPrefixes(prefixList.data.prefixes);
      if (!list.ok) return setError(list.message);
      setForums(list.data.forums);
      if (!page.ok) return setError(page.message);
      setTopics(page.data.topics);
      setHasMore(page.data.topics.length === PAGE);
    })();
    return () => {
      cancelled = true;
    };
  }, [forumId, filter]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    const page = await api<{ topics: Topic[] }>(
      `/forums/${forumId}/topics?limit=${PAGE}&offset=${topics.length}${filter ? `&prefijo=${filter}` : ''}`,
    );
    setLoadingMore(false);
    if (!page.ok) return setError(page.message);
    setTopics((current) => [...current, ...page.data.topics]);
    setHasMore(page.data.topics.length === PAGE);
  }, [forumId, topics.length, filter]);

  async function createTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(undefined);
    const result = await api<{ topic: Topic }>(`/forums/${forumId}/topics`, {
      method: 'POST',
      body: {
        title,
        body,
        prefixId: prefixId || undefined,
        poll: poll ? pollPayload(poll) : undefined,
        characterId: characterId || undefined,
      },
    });
    if (!result.ok) {
      setBusy(false);
      return setFormError(result.message);
    }
    titleDraft.clear();
    bodyDraft.clear();
    router.push(`/topics/${result.data.topic.id}`);
  }

  const forum = forums?.find((candidate) => candidate.id === forumId);
  // Migas de pan: de este foro hacia arriba por sus foros padre.
  const trail: Forum[] = [];
  for (let current = forum; current; current = forums?.find((f) => f.id === current!.parentForumId)) {
    trail.unshift(current);
    if (trail.length > 20) break;
  }

  if (error) {
    return (
      <>
        <p className="crumbs">
          <Link href="/">Inicio</Link>
        </p>
        <p className="error">{error}</p>
      </>
    );
  }
  if (!forums) return <p className="notice">Cargando…</p>;

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {trail.map((step) => (
          <span key={step.id}>
            {' › '}
            {step.id === forumId ? step.name : <Link href={`/forums/${step.id}`}>{step.name}</Link>}
          </span>
        ))}
      </p>
      <h2 className="page-title">
        {forum?.name ?? 'Foro'}
        {forum?.isLocked && <span className="badge suspended">bloqueado</span>}
      </h2>
      {forum?.description && <p className="muted">{forum.description}</p>}
      {session.role === 'admin' && forum?.access && forum.visibility && (
        <p>
          <AccessSelect
            kind="forums"
            id={forum.id}
            access={forum.access}
            visibility={forum.visibility}
            onSaved={(access, visibility) =>
              setForums((current) => current?.map((f) => (f.id === forum.id ? { ...f, access, visibility } : f)))
            }
          />
        </p>
      )}

      {prefixes.length > 0 && (
        <div className="prefix-filter" aria-label="Filtrar por prefijo">
          <span className="muted">Filtrar:</span>
          {prefixes.map((prefix) => (
            <button
              key={prefix.id}
              type="button"
              className={filter === prefix.id ? 'on' : undefined}
              aria-pressed={filter === prefix.id}
              onClick={() => setFilter(filter === prefix.id ? undefined : prefix.id)}
            >
              <PrefixBadge name={prefix.name} color={prefix.color} />
            </button>
          ))}
          {filter && (
            <button type="button" className="link-button" onClick={() => setFilter(undefined)}>
              Ver todos
            </button>
          )}
        </div>
      )}
      {topics.some((topic) => topic.unread) && (
        <p>
          <button type="button" className="secondary small" disabled={markingRead} onClick={markAllRead}>
            Marcar todo como leído
          </button>
        </p>
      )}
      <div className="card forum-card">
        {topics.length === 0 ? (
          <p className="notice">Todavía no hay temas. Crea el primero.</p>
        ) : (
          <ul className="forum-list">
            {topics.map((topic) => (
              <li key={topic.id} className={topic.unread ? 'forum-row unread' : 'forum-row'}>
                <div>
                  {topic.unread && <span className="unread-dot" title="Mensajes sin leer" aria-label="Mensajes sin leer" />}
                  <PrefixBadge name={topic.prefixName ?? null} color={topic.prefixColor ?? null} />
                  <Link href={`/topics/${topic.id}`} className="topic-title">
                    {topic.title}
                  </Link>
                  {topic.isPinned && <span className="badge active">fijado</span>}
                  {topic.isLocked && <span className="badge suspended">cerrado</span>}
                  {topic.unread && (
                    <Link href={`/topics/${topic.id}?primer-no-leido`} className="badge new">
                      nuevo · ir al primero sin leer
                    </Link>
                  )}
                  <p className="muted">
                    por <Writer authorId={topic.authorId} authorName={topic.authorName} characterId={topic.characterId} characterName={topic.characterName} />{' '}
                    · {formatDate(topic.createdAt)}
                    {topic.replyCount + 1 > POSTS_PER_PAGE && (
                      <>
                        {' · '}
                        <Link href={`/topics/${topic.id}?pagina=${Math.ceil((topic.replyCount + 1) / POSTS_PER_PAGE)}`}>
                          última página
                        </Link>
                      </>
                    )}
                  </p>
                </div>
                <span className="muted count">
                  {topic.replyCount} {topic.replyCount === 1 ? 'respuesta' : 'respuestas'}
                  <br />
                  {formatDate(topic.lastPostAt)}
                  {topic.replyCount > 0 && topic.lastPost && (
                    <>
                      <br />
                      último: <Writer {...topic.lastPost} />
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {hasMore && (
        <p>
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Cargando…' : 'Cargar más temas'}
          </button>
        </p>
      )}

      <h2>Nuevo tema</h2>
      {forum?.isLocked ? (
        <p className="notice">Este foro está bloqueado: no se pueden crear temas.</p>
      ) : forum?.canCreateTopic === false ? (
        <p className="notice">No tienes permiso para crear temas en este foro.</p>
      ) : (
        <form className="card form" onSubmit={createTopic}>
          {prefixes.length > 0 && (
            <label>
              Prefijo
              <select value={prefixId} onChange={(e) => setPrefixId(e.target.value)}>
                <option value="">— ninguno —</option>
                {prefixes.map((prefix) => (
                  <option key={prefix.id} value={prefix.id}>
                    {prefix.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Título
            <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="field">
            <span>Mensaje</span>
            <PostEditor value={body} onChange={setBody} disabled={busy} />
          </div>
          <DraftNotice
            draft={{
              ...bodyDraft,
              restored: bodyDraft.restored || titleDraft.restored,
              discard: () => {
                titleDraft.discard();
                bodyDraft.discard();
              },
            }}
          />
          <CharacterPicker accountName={session.displayName} value={characterId} onChange={setCharacterId} />
          <label className="split-pick">
            <input type="checkbox" checked={Boolean(poll)} onChange={(e) => setPoll(e.target.checked ? EMPTY_POLL : undefined)} />{' '}
            Añadir una encuesta
          </label>
          {poll && <PollBuilder value={poll} onChange={setPoll} />}
          {formError && <p className="error">{formError}</p>}
          <button type="submit" disabled={busy}>
            {busy ? 'Publicando…' : 'Publicar tema'}
          </button>
        </form>
      )}
    </>
  );
}

/** Quién escribió: el personaje (con la cuenta entre paréntesis) o la cuenta. */
function Writer({
  authorId,
  authorName,
  characterId,
  characterName,
}: {
  authorId: string | null;
  authorName: string | null;
  characterId?: string | null;
  characterName?: string | null;
}) {
  const account = authorId ? <Link href={`/users/${authorId}`}>{authorLabel(authorName)}</Link> : authorLabel(authorName);
  if (!characterId || !characterName) return account;
  return (
    <>
      <Link href={`/personajes/${characterId}`}>{characterName}</Link> <span className="played-by-inline">({account})</span>
    </>
  );
}

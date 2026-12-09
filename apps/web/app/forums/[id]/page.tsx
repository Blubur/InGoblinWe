'use client';

import { DiceRollInput, rollsPayload, type RollRequest } from '../../../components/DiceRollInput';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { AccessSelect } from '../../../components/AccessSelect';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type Forum, type Topic, type TopicPrefix } from '../../../lib/api';
import { PrefixBadge, prefixBadgeHtml } from '../../../components/PrefixBadge';
import { componentSlot, TemplatePage, type TemplateComponents } from '../../../components/CommunityCustomization';
import { escapeHtml, TrustedHtml } from '../../../lib/templates';
import { CharacterPicker } from '../../../components/CharacterPicker';
import { EMPTY_POLL, PollBuilder, pollPayload, type PollDraft } from '../../../components/PollBuilder';
import { authorLabel, formatDate } from '../../../lib/format';
import { PostEditor } from '../../../components/PostEditor';
import { DraftNotice, useDraft } from '../../../components/useDraft';
import { userHref, characterHref, useShortLinks } from '../../../lib/shortLinks';
import { EntityIcon } from '../../../components/EntityIcon';

/** Mensajes por página dentro de un tema (igual que en la página del tema). */
const POSTS_PER_PAGE = 20;

const PAGE = 30;

export default function ForumPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <ForumTopics forumId={id} session={session} />}</CommunityShell>;
}

function ForumTopics({ forumId, session }: { forumId: string; session: Session }) {
  const router = useRouter();
  const shortLinks = useShortLinks();
  const [forums, setForums] = useState<Forum[] | undefined>();
  const [topics, setTopics] = useState<Topic[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);

  const [prefixes, setPrefixes] = useState<TopicPrefix[]>([]);
  const [filter, setFilter] = useState<string | undefined>();
  const [prefixId, setPrefixId] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [rolls, setRolls] = useState<RollRequest[]>([]);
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
        rolls: rollsPayload(rolls),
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

  // Datos de la plantilla templates/foro.html (mismos que pinta el diseño original).
  const templateData = useMemo(() => {
    if (!forum) return {};
    return {
      foro: {
        id: forum.id,
        nombre: forum.name,
        descripcion: forum.description,
        icono: forum.icon ?? '',
        url: `/forums/${forum.id}`,
        bloqueado: forum.isLocked,
        temas: forum.topicCount,
        puede_crear_tema: forum.canCreateTopic !== false && !forum.isLocked,
        acceso: session.role === 'admin' && forum.access ? componentSlot('acceso') : null,
      },
      migas: trail.filter((step) => step.id !== forumId).map((step) => ({ nombre: step.name, url: `/forums/${step.id}` })),
      temas: topics.map((topic) => ({
        id: topic.id,
        titulo: topic.title,
        url: `/topics/${topic.id}`,
        url_primer_sin_leer: `/topics/${topic.id}?primer-no-leido`,
        sin_leer: Boolean(topic.unread),
        fijado: topic.isPinned,
        cerrado: topic.isLocked,
        prefijo: topic.prefixName ?? '',
        prefijo_html: new TrustedHtml(prefixBadgeHtml(topic.prefixName, topic.prefixColor)),
        autor: topic.characterName ?? authorLabel(topic.authorName),
        cuenta: authorLabel(topic.authorName),
        personaje: topic.characterName ?? '',
        autor_enlace: writerHtml(topic.authorId, topic.authorName, topic.characterId, topic.characterName),
        creado: topic.createdAt,
        respuestas: topic.replyCount,
        ultimo_mensaje: topic.lastPostAt,
        ultimo_enlace: topic.lastPost
          ? writerHtml(topic.lastPost.authorId, topic.lastPost.authorName, topic.lastPost.characterId, topic.lastPost.characterName)
          : null,
        ultima_pagina_url:
          topic.replyCount + 1 > POSTS_PER_PAGE ? `/topics/${topic.id}?pagina=${Math.ceil((topic.replyCount + 1) / POSTS_PER_PAGE)}` : null,
      })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forum, topics, forums, session.role, forumId, shortLinks]);

  // Partes interactivas: las usan el diseño original y los {{ componentes.x }} de la plantilla.
  const accessControl: ReactNode =
    session.role === 'admin' && forum?.access && forum.visibility ? (
      <AccessSelect
        kind="forums"
        id={forum.id}
        access={forum.access}
        visibility={forum.visibility}
        onSaved={(access, visibility) =>
          setForums((current) => current?.map((f) => (f.id === forum.id ? { ...f, access, visibility } : f)))
        }
      />
    ) : null;

  const prefixFilter: ReactNode =
    prefixes.length > 0 ? (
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
    ) : null;

  const markRead: ReactNode = topics.some((topic) => topic.unread) ? (
    <p>
      <button type="button" className="secondary small" disabled={markingRead} onClick={markAllRead}>
        Marcar todo como leído
      </button>
    </p>
  ) : null;

  const loadMoreButton: ReactNode = hasMore ? (
    <p>
      <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
        {loadingMore ? 'Cargando…' : 'Cargar más temas'}
      </button>
    </p>
  ) : null;

  const newTopic: ReactNode = forum?.isLocked ? (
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
      <DiceRollInput value={rolls} onChange={setRolls} disabled={busy} />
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
  );

  const components: TemplateComponents = {
    acceso: () => accessControl,
    filtro_prefijos: () => prefixFilter,
    marcar_leido: () => markRead,
    cargar_mas: () => loadMoreButton,
    nuevo_tema: () => newTopic,
  };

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

  const fallback = (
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
        <EntityIcon name={forum?.icon} className="forum-icon" />
        {forum?.name ?? 'Foro'}
        {forum?.isLocked && <span className="badge suspended">bloqueado</span>}
      </h2>
      {forum?.description && <p className="muted">{forum.description}</p>}
      {accessControl && <p>{accessControl}</p>}

      {prefixFilter}
      {markRead}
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
      {loadMoreButton}

      <h2>Nuevo tema</h2>
      {newTopic}
    </>
  );

  return <TemplatePage name="foro" data={templateData} components={components} fallback={fallback} />;
}

/** «Personaje (cuenta)» o «cuenta», con enlaces, como HTML para las plantillas. */
function writerHtml(
  authorId: string | null,
  authorName: string | null,
  characterId?: string | null,
  characterName?: string | null,
): TrustedHtml {
  const name = escapeHtml(authorLabel(authorName));
  const account = authorId ? `<a href="${userHref(authorId)}">${name}</a>` : name;
  if (!characterId || !characterName) return new TrustedHtml(account);
  return new TrustedHtml(`<a href="${characterHref(characterId)}">${escapeHtml(characterName)}</a> <span class="played-by-inline">(${account})</span>`);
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
  useShortLinks();
  const account = authorId ? <Link href={userHref(authorId)}>{authorLabel(authorName)}</Link> : authorLabel(authorName);
  if (!characterId || !characterName) return account;
  return (
    <>
      <Link href={characterHref(characterId)}>{characterName}</Link> <span className="played-by-inline">({account})</span>
    </>
  );
}

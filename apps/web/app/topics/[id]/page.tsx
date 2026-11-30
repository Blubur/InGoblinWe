'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AccessSelect } from '../../../components/AccessSelect';
import { Avatar } from '../../../components/Avatar';
import { PostBody } from '../../../components/PostBody';
import { CopyLink } from '../../../components/CopyLink';
import { PostEditor } from '../../../components/PostEditor';
import { quoteHtml } from '../../../lib/quote';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type DeletePostResult, type Forum, type Post, type Topic } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';

const PAGE = 20;

export default function TopicPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <TopicThread topicId={id} session={session} />}</CommunityShell>;
}

function TopicThread({ topicId, session }: { topicId: string; session: Session }) {
  const router = useRouter();
  const [topic, setTopic] = useState<Topic | undefined>();
  const [forums, setForums] = useState<Forum[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);

  const [body, setBody] = useState('');
  const replyForm = useRef<HTMLFormElement>(null);
  const [formError, setFormError] = useState<string | undefined>();
  const [sent, setSent] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [t, list, page] = await Promise.all([
        api<{ topic: Topic }>(`/topics/${topicId}`),
        api<{ forums: Forum[] }>('/forums'),
        api<{ posts: Post[] }>(`/topics/${topicId}/posts?limit=${PAGE}`),
      ]);
      if (cancelled) return;
      if (!t.ok) return setError(t.message);
      if (!page.ok) return setError(page.message);
      setTopic(t.data.topic);
      if (list.ok) setForums(list.data.forums);
      setPosts(page.data.posts);
      setHasMore(page.data.posts.length === PAGE);
    })();
    return () => {
      cancelled = true;
    };
  }, [topicId]);

  // El enlace propio de un mensaje es /topics/<tema>#post-<id> (también el de las citas): al
  // cargar, se piden más páginas hasta encontrarlo y se baja hasta él.
  const scrolledToHash = useRef(false);
  const pagesForHash = useRef(0);
  useEffect(() => {
    if (scrolledToHash.current || posts.length === 0 || !window.location.hash.startsWith('#post-')) return;
    const target = document.getElementById(window.location.hash.slice(1));
    if (target) {
      scrolledToHash.current = true;
      target.scrollIntoView({ block: 'start' });
    } else if (hasMore && !loadingMore && pagesForHash.current < 50) {
      pagesForHash.current += 1;
      void loadMore();
    } else if (!hasMore) {
      scrolledToHash.current = true; // El mensaje ya no existe (o no se puede ver).
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, hasMore, loadingMore]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    const page = await api<{ posts: Post[] }>(`/topics/${topicId}/posts?limit=${PAGE}&offset=${posts.length}`);
    setLoadingMore(false);
    if (!page.ok) return setError(page.message);
    setPosts((current) => [...current, ...page.data.posts]);
    setHasMore(page.data.posts.length === PAGE);
  }, [topicId, posts.length]);

  async function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFormError(undefined);
    setSent(undefined);
    const result = await api<{ post: Post }>(`/topics/${topicId}/posts`, { method: 'POST', body: { body } });
    setBusy(false);
    if (!result.ok) return setFormError(result.message);
    setBody('');
    setTopic((current) => (current ? { ...current, replyCount: current.replyCount + 1 } : current));
    if (hasMore) {
      // Aún hay mensajes sin cargar: el nuevo irá al final, cuando se lleguen a cargar.
      setSent('Respuesta publicada. Aparecerá al final del tema.');
    } else {
      setPosts((current) => [...current, result.data.post]);
    }
  }

  const [modBusy, setModBusy] = useState(false);
  const [modError, setModError] = useState<string | undefined>();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  async function saveTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setModBusy(true);
    setModError(undefined);
    const result = await api<{ topic: Topic }>(`/topics/${topicId}`, { method: 'PATCH', body: { title: titleDraft } });
    setModBusy(false);
    if (!result.ok) return setModError(result.message);
    setTopic((current) => ({ ...current, ...result.data.topic }));
    setEditingTitle(false);
  }

  /** Fijar/desfijar o cerrar/reabrir. Después se recargan los mensajes: cerrar cambia quién puede editar o borrar. */
  async function moderate(changes: { isPinned?: boolean; isLocked?: boolean }) {
    setModBusy(true);
    setModError(undefined);
    const result = await api<{ topic: Topic }>(`/topics/${topicId}`, { method: 'PATCH', body: changes });
    if (!result.ok) {
      setModBusy(false);
      return setModError(result.message);
    }
    setTopic((current) => ({ ...current, ...result.data.topic }));
    if (changes.isLocked !== undefined) {
      const page = await api<{ posts: Post[] }>(`/topics/${topicId}/posts?limit=${Math.max(posts.length, PAGE)}`);
      if (page.ok) setPosts(page.data.posts);
    }
    setModBusy(false);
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
  if (!topic) return <p className="notice">Cargando…</p>;

  const forum = forums.find((candidate) => candidate.id === topic.forumId);
  const canWrite = !topic.isLocked && !forum?.isLocked && topic.canReply !== false;

  /** Añade el mensaje citado al final de la respuesta y lleva hasta el formulario. */
  function quote(post: Post) {
    setBody((current) => current + quoteHtml(post));
    replyForm.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const trail: Forum[] = [];
  for (let current = forum; current; current = forums.find((f) => f.id === current!.parentForumId)) {
    trail.unshift(current);
    if (trail.length > 20) break;
  }

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {trail.map((step) => (
          <span key={step.id}>
            {' › '}
            <Link href={`/forums/${step.id}`}>{step.name}</Link>
          </span>
        ))}
      </p>
      {editingTitle ? (
        <form className="form title-form" onSubmit={saveTitle}>
          <label>
            Título
            <input required maxLength={200} value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} />
          </label>
          {modError && <p className="error">{modError}</p>}
          <div className="row-actions">
            <button type="submit" className="small" disabled={modBusy}>
              {modBusy ? 'Guardando…' : 'Guardar título'}
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={modBusy}
              onClick={() => {
                setEditingTitle(false);
                setModError(undefined);
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <h2 className="page-title">
          {topic.title}
          {topic.isPinned && <span className="badge active">fijado</span>}
          {topic.isLocked && <span className="badge suspended">cerrado</span>}
          <CopyLink path={`/topics/${topic.id}`} label="Copiar el enlace del tema" />
        </h2>
      )}
      {(topic.canLock || topic.canEditTitle) && !editingTitle && (
        <div className="row-actions">
          {topic.canEditTitle && (
            <button
              type="button"
              className="secondary small"
              disabled={modBusy}
              onClick={() => {
                setTitleDraft(topic.title);
                setModError(undefined);
                setEditingTitle(true);
              }}
            >
              Editar título
            </button>
          )}
          {topic.canLock && (
            <>
              <button type="button" className="secondary small" disabled={modBusy} onClick={() => moderate({ isPinned: !topic.isPinned })}>
                {topic.isPinned ? 'Desfijar' : 'Fijar'}
              </button>
              <button type="button" className="secondary small" disabled={modBusy} onClick={() => moderate({ isLocked: !topic.isLocked })}>
                {topic.isLocked ? 'Reabrir tema' : 'Cerrar tema'}
              </button>
            </>
          )}
          {modError && <span className="error">{modError}</span>}
        </div>
      )}
      {session.role === 'admin' && topic.access && topic.visibility && (
        <p>
          <AccessSelect
            kind="topics"
            id={topic.id}
            access={topic.access}
            visibility={topic.visibility}
            onSaved={(access, visibility) => setTopic((current) => (current ? { ...current, access, visibility } : current))}
          />
        </p>
      )}

      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          onQuote={canWrite ? quote : undefined}
          onChanged={(updated) => setPosts((current) => current.map((p) => (p.id === updated.id ? updated : p)))}
          onTopicDeleted={(forumId) => router.push(`/forums/${forumId}`)}
        />
      ))}
      {hasMore && (
        <p>
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Cargando…' : 'Cargar más mensajes'}
          </button>
        </p>
      )}

      <h2 id="responder">Responder</h2>
      {topic.isLocked || forum?.isLocked ? (
        <p className="notice">Este tema está cerrado: no admite respuestas.</p>
      ) : topic.canReply === false ? (
        <p className="notice">No tienes permiso para responder en este tema.</p>
      ) : (
        <form ref={replyForm} className="card form" onSubmit={reply}>
          <div className="field">
            <span>Mensaje</span>
            <PostEditor value={body} onChange={setBody} disabled={busy} />
          </div>
          {formError && <p className="error">{formError}</p>}
          {sent && <p className="success">{sent}</p>}
          <button type="submit" disabled={busy}>
            {busy ? 'Publicando…' : 'Responder'}
          </button>
        </form>
      )}
    </>
  );
}

/** Un mensaje: texto, o editor si se está editando, o el hueco si está borrado. */
function PostCard({
  post,
  onQuote,
  onChanged,
  onTopicDeleted,
}: {
  post: Post;
  /** Si se puede responder: añade el mensaje citado a la respuesta. */
  onQuote?: (post: Post) => void;
  onChanged: (post: Post) => void;
  onTopicDeleted: (forumId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const author = post.authorId ? <Link href={`/users/${post.authorId}`}>{authorLabel(post.authorName)}</Link> : authorLabel(post.authorName);

  if (post.deletedAt) {
    return (
      <article className="card post post-deleted">
        <p className="post-meta">
          <Avatar name={post.authorName} url={post.authorAvatarUrl} size="sm" />
          <strong>{author}</strong> · {formatDate(post.createdAt)}
        </p>
        <p className="post-body muted">Mensaje borrado.</p>
      </article>
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const result = await api<{ post: Post }>(`/posts/${post.id}`, { method: 'PATCH', body: { body: draft } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setEditing(false);
    onChanged(result.data.post);
  }

  async function remove() {
    const question = post.isFirst
      ? 'Es el mensaje que abre el tema: se borrará el tema entero con todas sus respuestas. ¿Seguir?'
      : '¿Borrar este mensaje? Quedará un aviso de «Mensaje borrado» en su lugar.';
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(undefined);
    const result = await api<DeletePostResult>(`/posts/${post.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    if (result.data.deleted === 'topic') return onTopicDeleted(result.data.forumId);
    onChanged(result.data.post);
  }

  return (
    <article className="card post" id={`post-${post.id}`}>
      <p className="post-meta">
        <Avatar name={post.authorName} url={post.authorAvatarUrl} size="sm" />
        <strong>{author}</strong> · {formatDate(post.createdAt)}
        {post.editedAt && <span title={`Editado el ${formatDate(post.editedAt)}`}> · editado</span>}
        <CopyLink path={`/topics/${post.topicId}#post-${post.id}`} label="Copiar el enlace del mensaje" />
      </p>
      {editing ? (
        <form className="form" onSubmit={save}>
          <PostEditor value={draft} onChange={setDraft} disabled={busy} />
          {error && <p className="error">{error}</p>}
          <div className="row-actions">
            <button type="submit" className="small" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              className="secondary small"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setDraft(post.body);
                setError(undefined);
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* HTML ya limpio por la API; con scripts va en una caja aislada (ver PostBody). */}
          <PostBody html={post.body} hasScripts={post.hasScripts} />
          {error && <p className="error">{error}</p>}
          {(post.canEdit || post.canDelete || onQuote) && (
            <div className="row-actions post-actions">
              {onQuote && (
                <button type="button" className="secondary small" onClick={() => onQuote(post)}>
                  Citar
                </button>
              )}
              {post.canEdit && (
                <button
                  type="button"
                  className="secondary small"
                  disabled={busy}
                  onClick={() => {
                    setDraft(post.body);
                    setEditing(true);
                  }}
                >
                  Editar
                </button>
              )}
              {post.canDelete && (
                <button type="button" className="secondary small" disabled={busy} onClick={remove}>
                  {post.isFirst ? 'Borrar tema' : 'Borrar'}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AccessSelect } from '../../../components/AccessSelect';
import { CommunityShell, type Session } from '../../../components/CommunityShell';
import { api, type Forum, type Post, type Topic } from '../../../lib/api';
import { authorLabel, formatDate } from '../../../lib/format';

const PAGE = 20;

export default function TopicPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{(session) => <TopicThread topicId={id} session={session} />}</CommunityShell>;
}

function TopicThread({ topicId, session }: { topicId: string; session: Session }) {
  const [topic, setTopic] = useState<Topic | undefined>();
  const [forums, setForums] = useState<Forum[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);

  const [body, setBody] = useState('');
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
      <h2 className="page-title">
        {topic.title}
        {topic.isPinned && <span className="badge active">fijado</span>}
        {topic.isLocked && <span className="badge suspended">cerrado</span>}
      </h2>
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
        <article key={post.id} className="card post">
          <p className="post-meta">
            <strong>
              {post.authorId ? <Link href={`/users/${post.authorId}`}>{authorLabel(post.authorName)}</Link> : authorLabel(post.authorName)}
            </strong>{' '}
            · {formatDate(post.createdAt)}
            {post.editedAt && ' · editado'}
          </p>
          {/* React escapa el texto: lo que se escribió se muestra tal cual, sin interpretar HTML. */}
          <p className="post-body">{post.body}</p>
        </article>
      ))}
      {hasMore && (
        <p>
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Cargando…' : 'Cargar más mensajes'}
          </button>
        </p>
      )}

      <h2>Responder</h2>
      {topic.isLocked || forum?.isLocked ? (
        <p className="notice">Este tema está cerrado: no admite respuestas.</p>
      ) : topic.canReply === false ? (
        <p className="notice">No tienes permiso para responder en este tema.</p>
      ) : (
        <form className="card form" onSubmit={reply}>
          <label>
            Mensaje
            <textarea required rows={5} maxLength={50000} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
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

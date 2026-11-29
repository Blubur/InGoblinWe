'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { CommunityShell } from '../../../../components/CommunityShell';
import { api, type UserTopic } from '../../../../lib/api';
import { formatDate } from '../../../../lib/format';

const PAGE = 20;

export default function UserTopicsPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{() => <UserTopics userId={id} />}</CommunityShell>;
}

function UserTopics({ userId }: { userId: string }) {
  const [topics, setTopics] = useState<UserTopic[] | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ topics: UserTopic[] }>(`/users/${userId}/topics?limit=${PAGE}`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setTopics(result.data.topics);
      setHasMore(result.data.topics.length === PAGE);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    const result = await api<{ topics: UserTopic[] }>(
      `/users/${userId}/topics?limit=${PAGE}&offset=${topics?.length ?? 0}`,
    );
    setLoadingMore(false);
    if (!result.ok) return setError(result.message);
    setTopics((current) => [...(current ?? []), ...result.data.topics]);
    setHasMore(result.data.topics.length === PAGE);
  }, [userId, topics?.length]);

  return (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href={`/users/${userId}`}>Perfil</Link>
        {' › Temas'}
      </p>
      <h2 className="page-title">Temas</h2>
      {error && <p className="error">{error}</p>}
      {!topics && !error && <p className="notice">Cargando…</p>}
      {topics && topics.length === 0 && <p className="notice">No ha creado ningún tema que puedas ver.</p>}
      {topics && topics.length > 0 && (
        <ul className="card forum-card forum-list">
          {topics.map((topic) => (
            <li key={topic.id} className="forum-row">
              <div>
                <Link href={`/topics/${topic.id}`}>{topic.title}</Link>
                <p className="muted">
                  en <Link href={`/forums/${topic.forumId}`}>{topic.forumName}</Link> · {formatDate(topic.createdAt)}
                </p>
              </div>
              <div className="count muted">
                {topic.replyCount} {topic.replyCount === 1 ? 'respuesta' : 'respuestas'}
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <p>
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Cargando…' : 'Cargar más'}
          </button>
        </p>
      )}
    </>
  );
}

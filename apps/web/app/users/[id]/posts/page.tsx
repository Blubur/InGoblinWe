'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CommunityShell } from '../../../../components/CommunityShell';
import { TemplatePage } from '../../../../components/CommunityCustomization';
import { api, type UserPost } from '../../../../lib/api';
import { formatDate, profileHref } from '../../../../lib/format';

const PAGE = 20;

export default function UserPostsPage() {
  const { id } = useParams<{ id: string }>();
  return <CommunityShell>{() => <UserPosts userId={id} />}</CommunityShell>;
}

function UserPosts({ userId }: { userId: string }) {
  const [posts, setPosts] = useState<UserPost[] | undefined>();
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ posts: UserPost[] }>(`/users/${userId}/posts?limit=${PAGE}`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setPosts(result.data.posts);
      setHasMore(result.data.posts.length === PAGE);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    const result = await api<{ posts: UserPost[] }>(
      `/users/${userId}/posts?limit=${PAGE}&offset=${posts?.length ?? 0}`,
    );
    setLoadingMore(false);
    if (!result.ok) return setError(result.message);
    setPosts((current) => [...(current ?? []), ...result.data.posts]);
    setHasMore(result.data.posts.length === PAGE);
  }, [userId, posts?.length]);

  // Datos de la plantilla templates/mensajes_usuario.html (los mismos que pinta el diseño original).
  const templateData = useMemo(
    () => ({
      mensajes: (posts ?? []).map((post) => ({
        id: post.id,
        tema: post.topicTitle,
        tema_url: `/topics/${post.topicId}`,
        url: `/topics/${post.topicId}#post-${post.id}`,
        fecha: post.createdAt,
        extracto: post.excerpt,
      })),
      perfil_url: profileHref(userId),
    }),
    [posts, userId],
  );

  const moreButton = hasMore ? (
    <p>
      <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore}>
        {loadingMore ? 'Cargando…' : 'Cargar más'}
      </button>
    </p>
  ) : null;

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href={profileHref(userId)}>Perfil</Link>
        {' › Mensajes'}
      </p>
      <h2 className="page-title">Mensajes</h2>
      {posts && posts.length === 0 && <p className="notice">No ha escrito ningún mensaje que puedas ver.</p>}
      {posts?.map((post) => (
        <article key={post.id} className="card post">
          <p className="post-meta">
            en <Link href={`/topics/${post.topicId}`}>{post.topicTitle}</Link> · {formatDate(post.createdAt)}
          </p>
          <p className="post-body">{post.excerpt}</p>
        </article>
      ))}
      {moreButton}
    </>
  );

  if (!posts) return error ? <p className="error">{error}</p> : <p className="notice">Cargando…</p>;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <TemplatePage name="mensajes_usuario" data={templateData} components={{ cargar_mas: () => moreButton }} fallback={fallback} />
    </>
  );
}

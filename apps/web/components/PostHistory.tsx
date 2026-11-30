'use client';

import { useEffect, useState } from 'react';
import { api, type PostRevision } from '../lib/api';
import { authorLabel, formatDate } from '../lib/format';
import { PostBody } from './PostBody';

/**
 * Versiones anteriores de un mensaje (las ven el autor, los moderadores y los administradores).
 * Se piden al abrir el panel.
 */
export function PostHistory({ postId, onClose }: { postId: string; onClose: () => void }) {
  const [revisions, setRevisions] = useState<PostRevision[] | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ revisions: PostRevision[] }>(`/posts/${postId}/revisions`);
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      setRevisions(result.data.revisions);
    })();
    return () => {
      cancelled = true;
    };
  }, [postId]);

  return (
    <section className="post-history" aria-label="Historial de ediciones">
      <div className="post-history-head">
        <strong>Versiones anteriores</strong>
        <button type="button" className="link-button" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!error && !revisions && <p className="muted">Cargando el historial…</p>}
      {revisions?.length === 0 && <p className="muted">No hay versiones anteriores guardadas.</p>}
      {revisions?.map((revision, i) => (
        <div key={revision.id} className="revision">
          <p className="revision-meta">
            Versión {revisions.length - i} · sustituida el {formatDate(revision.createdAt)} por{' '}
            {authorLabel(revision.editedByName)}
          </p>
          <PostBody html={revision.body} hasScripts={revision.hasScripts} />
        </div>
      ))}
    </section>
  );
}

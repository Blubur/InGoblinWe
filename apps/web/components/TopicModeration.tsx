'use client';

import { useState, type FormEvent } from 'react';
import { api, type Forum, type Topic } from '../lib/api';

/** Saca el id de un tema de un enlace (…/topics/<id>…) o lo toma tal cual. */
function topicIdFrom(text: string): string | null {
  const match = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text);
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * Herramientas de moderación del tema (moderadores con forum.delete y administradores):
 * mover a otro foro, dividir (los mensajes se eligen en la lista con las casillas) y unir con otro
 * tema pegando su enlace.
 */
export function TopicModeration({
  topic,
  forums,
  selected,
  splitting,
  onSplittingChange,
  onMoved,
  onSplit,
  onMerged,
}: {
  topic: Topic;
  forums: Forum[];
  /** Mensajes marcados para dividir. */
  selected: string[];
  splitting: boolean;
  onSplittingChange: (on: boolean) => void;
  onMoved: (topic: Topic) => void;
  onSplit: (topic: Topic) => void;
  onMerged: (topic: Topic) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [forumId, setForumId] = useState(topic.forumId);
  const [splitTitle, setSplitTitle] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');

  async function run<T>(path: string, body: unknown, done: (data: T) => void) {
    setBusy(true);
    setError(undefined);
    const result = await api<T>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    done(result.data);
  }

  function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run<{ topic: Topic }>(`/topics/${topic.id}/move`, { forumId }, (data) => onMoved(data.topic));
  }

  function split(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run<{ topic: Topic }>(`/topics/${topic.id}/split`, { postIds: selected, title: splitTitle }, (data) => onSplit(data.topic));
  }

  function merge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetTopicId = topicIdFrom(mergeTarget);
    if (!targetTopicId) return setError('Pega el enlace del tema con el que quieres unir este');
    if (!window.confirm('Los mensajes de este tema pasarán al otro y este tema desaparecerá. ¿Seguir?')) return;
    void run<{ topic: Topic }>(`/topics/${topic.id}/merge`, { targetTopicId }, (data) => onMerged(data.topic));
  }

  if (!open) {
    return (
      <button type="button" className="secondary small" onClick={() => setOpen(true)}>
        Moderar el tema
      </button>
    );
  }

  return (
    <section className="mod-panel" aria-label="Moderación del tema">
      <div className="post-history-head">
        <strong>Moderación</strong>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setOpen(false);
            onSplittingChange(false);
          }}
        >
          Cerrar
        </button>
      </div>

      <form className="row-actions" onSubmit={move}>
        <label>
          Mover a
          <select value={forumId} onChange={(e) => setForumId(e.target.value)}>
            {forums.map((forum) => (
              <option key={forum.id} value={forum.id}>
                {forum.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="small" disabled={busy || forumId === topic.forumId}>
          Mover
        </button>
      </form>

      {splitting ? (
        <form className="row-actions" onSubmit={split}>
          <label>
            Título del tema nuevo ({selected.length} {selected.length === 1 ? 'mensaje' : 'mensajes'} marcados)
            <input required maxLength={200} value={splitTitle} onChange={(e) => setSplitTitle(e.target.value)} />
          </label>
          <button type="submit" className="small" disabled={busy || selected.length === 0}>
            Dividir
          </button>
          <button type="button" className="secondary small" onClick={() => onSplittingChange(false)}>
            Cancelar
          </button>
        </form>
      ) : (
        <p>
          <button type="button" className="secondary small" onClick={() => onSplittingChange(true)}>
            Dividir el tema…
          </button>{' '}
          <span className="muted">Marca en la lista los mensajes que pasan a un tema nuevo (el primero no).</span>
        </p>
      )}

      <form className="row-actions" onSubmit={merge}>
        <label>
          Unir con el tema (pega su enlace)
          <input value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)} placeholder="https://…/topics/…" />
        </label>
        <button type="submit" className="small" disabled={busy || !mergeTarget.trim()}>
          Unir
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

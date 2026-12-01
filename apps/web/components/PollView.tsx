'use client';

import { useEffect, useState } from 'react';
import { api, type Poll } from '../lib/api';
import { formatDate } from '../lib/format';

/** Encuesta del tema: votar (si se puede) y, después de votar o al cerrarse, los resultados. */
export function PollView({ topicId }: { topicId: string }) {
  const [poll, setPoll] = useState<Poll | null | undefined>();
  const [choice, setChoice] = useState<string[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await api<{ poll: Poll | null }>(`/topics/${topicId}/poll`);
      if (!cancelled && result.ok) setPoll(result.data.poll);
    })();
    return () => {
      cancelled = true;
    };
  }, [topicId]);

  if (!poll) return null;

  async function vote() {
    setBusy(true);
    setError(undefined);
    const result = await api<{ poll: Poll }>(`/topics/${topicId}/poll/vote`, { method: 'POST', body: { optionIds: choice } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setPoll(result.data.poll);
  }

  const showResults = poll.options.every((option) => option.votes !== null);
  const total = poll.options.reduce((sum, option) => sum + (option.votes ?? 0), 0);

  return (
    <section className="card poll" aria-label="Encuesta">
      <strong>{poll.question}</strong>
      <span className="muted">
        {poll.multiple ? 'Se pueden elegir varias opciones.' : 'Una sola opción.'}{' '}
        {poll.closed ? 'Encuesta cerrada.' : poll.closesAt ? `Se cierra el ${formatDate(poll.closesAt)}.` : ''}
        {showResults && poll.voters !== null && ` ${poll.voters} ${poll.voters === 1 ? 'persona ha votado' : 'personas han votado'}.`}
      </span>
      {poll.options.map((option) => {
        const mine = poll.myVotes.includes(option.id);
        const percent = showResults && total > 0 ? Math.round(((option.votes ?? 0) / total) * 100) : 0;
        return (
          <div key={option.id} className="poll-option">
            {poll.canVote ? (
              <label className="split-pick">
                <input
                  type={poll.multiple ? 'checkbox' : 'radio'}
                  name={`poll-${poll.id}`}
                  checked={choice.includes(option.id)}
                  onChange={(e) =>
                    setChoice((current) =>
                      poll.multiple
                        ? e.target.checked
                          ? [...current, option.id]
                          : current.filter((id) => id !== option.id)
                        : [option.id],
                    )
                  }
                />{' '}
                {option.label}
              </label>
            ) : (
              <span>
                {option.label}
                {mine && <strong> · tu voto</strong>}
                {showResults && ` · ${option.votes} (${percent} %)`}
              </span>
            )}
            {showResults && !poll.canVote && (
              <span className="poll-bar" aria-hidden="true">
                <span style={{ width: `${percent}%` }} />
              </span>
            )}
          </div>
        );
      })}
      {poll.canVote && (
        <p>
          <button type="button" className="small" disabled={busy || choice.length === 0} onClick={vote}>
            {busy ? 'Votando…' : 'Votar'}
          </button>{' '}
          <span className="muted">Los resultados se ven después de votar.</span>
        </p>
      )}
      {!poll.canVote && !showResults && <span className="muted">Los resultados se verán cuando votes o se cierre la encuesta.</span>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

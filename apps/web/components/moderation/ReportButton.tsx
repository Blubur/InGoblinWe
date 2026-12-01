'use client';

import { useState, type FormEvent } from 'react';
import { api, type ReportReason } from '../../lib/api';

let reasonsCache: Promise<ReportReason[]> | undefined;

/** Motivos de reporte de la comunidad (una vez por carga). */
function loadReasons(): Promise<ReportReason[]> {
  reasonsCache ??= api<{ settings: { reportReasons: ReportReason[] } }>('/moderation/settings').then((result) =>
    result.ok ? result.data.settings.reportReasons : [],
  );
  return reasonsCache;
}

/** Qué se reporta: un mensaje del foro (por defecto), un perfil o un mensaje privado. */
export type ReportTarget = { kind: 'mensaje'; postId: string } | { kind: 'perfil'; userId: string } | { kind: 'privado'; messageId: string };

function reportPath(target: ReportTarget): string {
  if (target.kind === 'perfil') return `/moderation/users/${target.userId}/report`;
  if (target.kind === 'privado') return `/moderation/private-messages/${target.messageId}/report`;
  return `/moderation/posts/${target.postId}/report`;
}

/**
 * «Reportar» algo ajeno: motivo y comentario para los moderadores. En los mensajes privados, el
 * reporte lleva un fragmento del mensaje (los moderadores no pueden leer la conversación).
 */
export function ReportButton({ postId, target, label = 'Reportar' }: { postId?: string; target?: ReportTarget; label?: string }) {
  const what: ReportTarget | undefined = target ?? (postId ? { kind: 'mensaje', postId } : undefined);
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<ReportReason[]>([]);
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [sent, setSent] = useState(false);

  async function start() {
    setOpen(true);
    const list = await loadReasons();
    setReasons(list);
    setReason((current) => current || list[0]?.clave || '');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    if (!what) return;
    const result = await api(reportPath(what), { method: 'POST', body: { reason, comment } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSent(true);
    setOpen(false);
  }

  if (sent) return <span className="muted small-text report-sent">Reportado. Gracias: los moderadores lo revisarán.</span>;
  if (!open) {
    return (
      <button type="button" className="secondary small report-button" onClick={() => void start()}>
        {label}
      </button>
    );
  }
  return (
    <form className="form report-form" onSubmit={submit}>
      <label>
        Motivo
        <select required value={reason} onChange={(e) => setReason(e.target.value)}>
          {reasons.map((item) => (
            <option key={item.clave} value={item.clave}>
              {item.etiqueta}
            </option>
          ))}
        </select>
      </label>
      {what?.kind === 'privado' && (
        <p className="muted small-text">Los moderadores verán un fragmento de este mensaje, pero no el resto de la conversación.</p>
      )}
      <label>
        Comentario para los moderadores (opcional)
        <textarea rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {error && <p className="error small-text">{error}</p>}
      <p className="row-actions">
        <button type="submit" className="small" disabled={busy || !reason}>
          {busy ? 'Enviando…' : 'Enviar reporte'}
        </button>
        <button type="button" className="secondary small" onClick={() => setOpen(false)}>
          Cancelar
        </button>
      </p>
    </form>
  );
}

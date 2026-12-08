'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type ModerationLogEntry, type ModerationSettings, type ModerationSummary, type Report, type Sanction } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { refreshModerationSummary, type Session } from '../CommunityShell';
import { useRecipients } from '../RecipientPicker';
import { userHref, useShortLinks } from '../../lib/shortLinks';
import { Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPage, WsPane, WsSplit, useWs, type WsTab } from '../admin/Workspace';

type Tab = 'reportes' | 'sanciones' | 'historial' | 'ajustes';

export const ACTION_LABELS: Record<string, string> = {
  borrar_mensaje: 'Borró un mensaje',
  borrar_tema: 'Borró un tema',
  cerrar_tema: 'Cerró un tema',
  abrir_tema: 'Abrió un tema',
  fijar_tema: 'Fijó un tema',
  desfijar_tema: 'Desfijó un tema',
  mover_tema: 'Movió un tema',
  dividir_tema: 'Dividió un tema',
  unir_temas: 'Unió temas',
  resolver_reporte: 'Resolvió un reporte',
  descartar_reporte: 'Descartó un reporte',
  silenciar: 'Silenció',
  expulsar: 'Expulsó',
  levantar_silencio: 'Levantó un silencio',
  levantar_expulsion: 'Levantó una expulsión',
  advertir: 'Advirtió',
  ocultar_mensaje: 'Ocultó un mensaje',
  mostrar_mensaje: 'Volvió a mostrar un mensaje',
  ajustes: 'Cambió los ajustes de moderación',
};

const DURATIONS: [string, number | null][] = [
  ['1 hora', 1],
  ['1 día', 24],
  ['3 días', 72],
  ['1 semana', 168],
  ['1 mes', 720],
  ['Para siempre', null],
];

function until(expiresAt: string | null): string {
  return expiresAt ? `hasta ${formatDate(expiresAt)}` : 'para siempre';
}

type SanctionKind = Sanction['kind'];

const SANCTION_LABELS: Record<SanctionKind, string> = { silencio: 'Silencio', expulsion: 'Expulsión', advertencia: 'Advertencia' };

/** Qué se reportó y dónde verlo. */
function ReportTarget({ report }: { report: Report }) {
  useShortLinks();
  const who = <strong>{report.reportedUserName ?? 'alguien'}</strong>;
  if (report.targetKind === 'perfil') {
    return (
      <p>
        Perfil de {report.reportedUserId ? <Link href={userHref(report.reportedUserId)}>{who}</Link> : who}
      </p>
    );
  }
  if (report.targetKind === 'privado') {
    return (
      <p>
        Mensaje privado de {who}{' '}
        <span className="muted small-text">
          {report.messageId ? '(la conversación es privada: solo ves el fragmento reportado)' : '(ya borrado)'}
        </span>
      </p>
    );
  }
  return (
    <p>
      Mensaje de {who}
      {report.topicId && report.postId ? (
        <>
          {' '}
          en <Link href={`/topics/${report.topicId}#post-${report.postId}`}>{report.topicTitle ?? 'el tema'}</Link>
        </>
      ) : (
        <span className="muted"> (ya borrado)</span>
      )}
    </p>
  );
}

// ---------- Reportes ----------

function targetLabel(report: Report): string {
  const who = report.reportedUserName ?? 'alguien';
  if (report.targetKind === 'perfil') return `Perfil de ${who}`;
  if (report.targetKind === 'privado') return `Privado de ${who}`;
  return report.topicTitle ? `${who} en «${report.topicTitle}»` : `Mensaje de ${who}`;
}

function ReportPane({ report, reasonLabel, onClosed }: { report: Report; reasonLabel: string; onClosed: (status: 'resuelto' | 'descartado') => void }) {
  const { fail } = useWs();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function close(status: 'resuelto' | 'descartado') {
    setBusy(true);
    const result = await api(`/moderation/reports/${report.id}/close`, { method: 'POST', body: { status, note } });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    onClosed(status);
  }

  return (
    <WsPane
      title={reasonLabel}
      meta={`de ${report.reporterName ?? 'alguien'} · ${formatDate(report.createdAt)}`}
      actions={
        report.status === 'abierto' ? (
          <>
            <button
              type="button"
              className="secondary small"
              disabled={busy}
              title={report.targetKind === 'mensaje' ? 'Si el mensaje se ocultó por los reportes y no queda ninguno abierto, vuelve a verse' : undefined}
              onClick={() => void close('descartado')}
            >
              Descartar
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => void close('resuelto')}>
              Resuelto
            </button>
          </>
        ) : (
          <span className="badge neutral">
            {report.status} {report.resolvedByName ? `por ${report.resolvedByName}` : ''}
          </span>
        )
      }
    >
      <div className="ws-page">
        <WsCard title="Qué se reporta" className="moderation-report">
          <ReportTarget report={report} />
          {report.excerpt && <blockquote>{report.excerpt}</blockquote>}
        </WsCard>
        {report.comment && (
          <WsCard title="Comentario de quien reporta">
            <p>
              <em>«{report.comment}»</em>
            </p>
          </WsCard>
        )}
        {report.status === 'abierto' ? (
          <WsCard title="Nota (opcional)" hint="Qué se hizo. Queda en el historial con el reporte.">
            <input aria-label="Nota (opcional)" placeholder="Por ejemplo: mensaje editado y aviso al autor" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </WsCard>
        ) : (
          report.resolutionNote && (
            <WsCard title="Nota">
              <p>{report.resolutionNote}</p>
            </WsCard>
          )
        )}
      </div>
    </WsPane>
  );
}

const STATUS_LABELS = { abierto: 'Abiertos', resuelto: 'Resueltos', descartado: 'Descartados' } as const;

function ReportsTab({ onChanged }: { onChanged: () => void }) {
  const { notify } = useWs();
  const [status, setStatus] = useState<'abierto' | 'resuelto' | 'descartado'>('abierto');
  const [reports, setReports] = useState<Report[] | undefined>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | undefined>();

  const load = useCallback(async () => {
    const [list, settings] = await Promise.all([
      api<{ reports: Report[] }>(`/moderation/reports?estado=${status}&limit=100`),
      api<{ settings: Pick<ModerationSettings, 'reportReasons'> }>('/moderation/settings'),
    ]);
    if (!list.ok) return setError(list.message);
    setReports(list.data.reports);
    if (settings.ok) setLabels(Object.fromEntries(settings.data.settings.reportReasons.map((reason) => [reason.clave, reason.etiqueta])));
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!reports) return <WsLoading error={error} />;
  const current = reports.find((report) => report.id === selected) ?? reports[0];
  const label = (report: Report) => labels[report.reason] ?? report.reason;

  return (
    <WsSplit
      list={
        <WsList
          title="Reportes"
          count={reports.length}
          narrowLabel={`Reportes ${STATUS_LABELS[status].toLowerCase()}`}
          actions={
            <select className="ws-list-select" value={status} aria-label="Qué reportes" onChange={(e) => (setSelected(undefined), setStatus(e.target.value as typeof status))}>
              {(['abierto', 'resuelto', 'descartado'] as const).map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          }
        >
          <WsListGroup empty={status === 'abierto' ? 'No hay reportes pendientes.' : 'No hay reportes aquí.'}>
            {reports.map((report) => (
              <WsItem
                key={report.id}
                active={current?.id === report.id}
                onSelect={() => setSelected(report.id)}
                label={label(report)}
                meta={`${targetLabel(report)} · ${formatDate(report.createdAt)}`}
              />
            ))}
          </WsListGroup>
        </WsList>
      }
    >
      {current ? (
        <ReportPane
          key={current.id}
          report={current}
          reasonLabel={label(current)}
          onClosed={(closed) => {
            notify(closed === 'resuelto' ? 'Reporte resuelto' : 'Reporte descartado');
            setSelected(undefined);
            void load();
            onChanged();
          }}
        />
      ) : (
        <WsPane>
          <WsEmpty title={status === 'abierto' ? 'Todo al día' : 'Nada por aquí'}>
            <p>{status === 'abierto' ? 'No hay reportes pendientes.' : `No hay reportes ${STATUS_LABELS[status].toLowerCase()}.`}</p>
          </WsEmpty>
        </WsPane>
      )}
    </WsSplit>
  );
}

// ---------- Sanciones ----------

function SanctionsTab({ session }: { session: Session }) {
  const { members } = useRecipients();
  const [sanctions, setSanctions] = useState<Sanction[] | undefined>();
  const [activeOnly, setActiveOnly] = useState(true);
  const [userId, setUserId] = useState('');
  const [kind, setKind] = useState<SanctionKind>('silencio');
  const [hours, setHours] = useState<number | null>(24);
  const [reason, setReason] = useState('');
  const { notify, fail } = useWs();

  const load = useCallback(async () => {
    const result = await api<{ sanctions: Sanction[] }>(`/moderation/sanctions?vigentes=${activeOnly ? '1' : '0'}&limit=100`);
    if (!result.ok) return fail(result.message);
    setSanctions(result.data.sanctions);
  }, [activeOnly, fail]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await api<{ sanction: Sanction }>('/moderation/sanctions', { method: 'POST', body: { userId, kind, hours, reason } });
    if (!result.ok) return fail(result.message);
    const name = result.data.sanction.userName ?? 'Esa persona';
    notify(
      kind === 'advertencia'
        ? `${name} ha recibido la advertencia (le llega un aviso).`
        : `${name} queda ${kind === 'silencio' ? 'silenciada' : 'expulsada'} ${until(result.data.sanction.expiresAt)}.`,
    );
    setReason('');
    void load();
  }

  async function revoke(sanction: Sanction) {
    if (!window.confirm(`¿Levantar la sanción de ${sanction.userName ?? 'esta persona'}?`)) return;
    const result = await api(`/moderation/sanctions/${sanction.id}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify('Sanción levantada');
    void load();
  }

  const active = (sanction: Sanction) =>
    sanction.kind !== 'advertencia' && !sanction.revokedAt && (!sanction.expiresAt || new Date(sanction.expiresAt) > new Date());

  return (
    <WsPane
      title="Sanciones"
      actions={
        <label className="inline-check">
          <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Solo las vigentes
        </label>
      }
    >
      <div className="ws-page wide">
      <WsCard
        title="Sancionar o advertir a un miembro"
        hint="Advertir: no limita nada, pero queda en el historial. Silenciar: puede leer, pero no publicar, escribir mensajes ni comprar. Expulsar: no puede entrar en la comunidad. La persona recibe un aviso con el motivo. A los administradores no se les puede sancionar."
      >
      <form className="form" onSubmit={create}>
        <div className="ws-fields">
          <label>
            Miembro
            <select required value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">— elige a alguien —</option>
              {(members ?? [])
                .filter((member) => member.userId !== session.id)
                .map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.displayName}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Sanción
            <select value={kind} onChange={(e) => setKind(e.target.value as SanctionKind)}>
              <option value="advertencia">Advertir</option>
              <option value="silencio">Silenciar</option>
              <option value="expulsion">Expulsar</option>
            </select>
          </label>
          {kind !== 'advertencia' && (
            <label>
              Duración
              <select value={hours === null ? '' : String(hours)} onChange={(e) => setHours(e.target.value === '' ? null : Number(e.target.value))}>
                {DURATIONS.map(([label, value]) => (
                  <option key={label} value={value === null ? '' : String(value)}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label>
          Motivo (lo verá la persona sancionada)
          <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="ws-actions">
          <button type="submit" disabled={!userId}>
            Aplicar
          </button>
        </div>
      </form>
      </WsCard>
      <WsCard title={activeOnly ? 'Vigentes' : 'Todas (con advertencias)'}>
      {!sanctions && <p className="ws-muted">Cargando…</p>}
      {sanctions?.length === 0 && <p className="ws-muted">No hay sanciones{activeOnly ? ' vigentes' : ''}.</p>}
      {sanctions && sanctions.length > 0 && (
        <div className="ws-table">
          <table>
            <thead>
              <tr>
                <th>Quién</th>
                <th>Sanción</th>
                <th>Hasta</th>
                <th>Motivo</th>
                <th>Por</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sanctions.map((sanction) => (
                <tr key={sanction.id}>
                  <td>{sanction.userName ?? 'Usuario eliminado'}</td>
                  <td>{SANCTION_LABELS[sanction.kind]}</td>
                  <td>
                    {sanction.kind === 'advertencia'
                      ? '—'
                      : sanction.revokedAt
                        ? `Levantada ${formatDate(sanction.revokedAt)}${sanction.revokedByName ? ` por ${sanction.revokedByName}` : ''}`
                        : sanction.expiresAt
                          ? formatDate(sanction.expiresAt)
                          : 'Para siempre'}
                  </td>
                  <td>{sanction.reason}</td>
                  <td>
                    {sanction.createdByName ?? '—'} · {formatDate(sanction.createdAt)}
                  </td>
                  <td className="actions">
                    {active(sanction) && (
                      <button type="button" className="secondary small" onClick={() => void revoke(sanction)}>
                        Levantar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </WsCard>
      </div>
    </WsPane>
  );
}

// ---------- Historial ----------

function LogTab() {
  const [entries, setEntries] = useState<ModerationLogEntry[] | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    void api<{ entries: ModerationLogEntry[] }>('/moderation/log?limit=100').then((result) => (result.ok ? setEntries(result.data.entries) : setError(result.message)));
  }, []);

  if (!entries) return <WsLoading error={error} />;
  return (
    <WsPane title="Historial" meta="las 100 últimas acciones">
    <WsCard>
    {entries.length === 0 ? <p className="ws-muted">Todavía no hay acciones de moderación.</p> : (
    <div className="ws-table">
      <table>
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Quién</th>
            <th>Qué</th>
            <th>A quién</th>
            <th>Detalles</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td>{formatDate(entry.createdAt)}</td>
              <td>{entry.actorName ?? (entry.actorId === null && entry.action === 'ocultar_mensaje' ? 'Automático' : '—')}</td>
              <td>
                {entry.topicId && entry.action !== 'borrar_tema' ? <Link href={`/topics/${entry.topicId}`}>{ACTION_LABELS[entry.action] ?? entry.action}</Link> : (ACTION_LABELS[entry.action] ?? entry.action)}
              </td>
              <td>{entry.targetUserName ?? ''}</td>
              <td>{entry.details}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    )}
    </WsCard>
    </WsPane>
  );
}

// ---------- Ajustes ----------

function SettingsTab() {
  const [settings, setSettings] = useState<ModerationSettings | undefined>();
  const [newWord, setNewWord] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(true);
  const [busy, setBusy] = useState(false);
  const { notify, fail } = useWs();

  useEffect(() => {
    void api<{ settings: ModerationSettings }>('/moderation/settings').then((result) => (result.ok ? setSettings(result.data.settings) : setError(result.message)));
  }, []);

  if (!settings) return <WsLoading error={error} />;
  const patch = (changes: Partial<ModerationSettings>) => {
    setSaved(false);
    setSettings({ ...settings, ...changes });
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setBusy(true);
    const result = await api<{ settings: ModerationSettings }>('/moderation/settings', { method: 'PUT', body: settings });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setSettings(result.data.settings);
    setSaved(true);
    notify('Ajustes guardados');
  }

  return (
    <WsPane
      title="Ajustes"
      meta={saved ? 'Todo guardado' : 'Hay cambios sin guardar'}
      actions={
        <button type="submit" form="moderation-settings" className="small" disabled={busy || saved}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
      }
    >
    <form id="moderation-settings" className="ws-page" onSubmit={save}>
      <WsCard title={`Motivos para reportar (${settings.reportReasons.length})`}>
      <div className="form">
      {settings.reportReasons.map((reason, index) => (
        <div key={index} className="word-filter-row">
          <input
            aria-label="Texto del motivo"
            required
            maxLength={80}
            value={reason.etiqueta}
            onChange={(e) => patch({ reportReasons: settings.reportReasons.map((item, i) => (i === index ? { ...item, etiqueta: e.target.value } : item)) })}
          />
          <code className="muted">{reason.clave}</code>
          <button
            type="button"
            className="secondary small"
            disabled={settings.reportReasons.length <= 1}
            onClick={() => patch({ reportReasons: settings.reportReasons.filter((_, i) => i !== index) })}
          >
            Quitar
          </button>
        </div>
      ))}
      <p>
        <button
          type="button"
          className="secondary small"
          disabled={settings.reportReasons.length >= 20}
          onClick={() => patch({ reportReasons: [...settings.reportReasons, { clave: `motivo_${Date.now().toString(36)}`, etiqueta: 'Motivo nuevo' }] })}
        >
          Añadir un motivo
        </button>
      </p>
      </div>
      </WsCard>

      <WsCard title="Reportes">
      <div className="form">
      <label className="inline-check">
        <input type="checkbox" checked={settings.notifyModerators} onChange={(e) => patch({ notifyModerators: e.target.checked })} /> Avisar en la
        campana a quien puede atender cada reporte nuevo
      </label>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={settings.autoHideThreshold !== null}
          onChange={(e) => patch({ autoHideThreshold: e.target.checked ? (settings.autoHideThreshold ?? 3) : null })}
        />{' '}
        Ocultar un mensaje automáticamente al recibir
        <input
          type="number"
          className="narrow-number"
          aria-label="Reportes para ocultar"
          min={1}
          max={50}
          disabled={settings.autoHideThreshold === null}
          value={settings.autoHideThreshold ?? 3}
          onChange={(e) => patch({ autoHideThreshold: Math.min(50, Math.max(1, Number(e.target.value) || 1)) })}
        />
        reportes abiertos de personas distintas
      </label>
      <p className="muted small-text">
        Un mensaje oculto solo lo ven su autor y quien modera su foro, hasta que se vuelva a mostrar (con «Mostrar» en el mensaje, o al descartar
        sus reportes abiertos).
      </p>
      </div>
      </WsCard>

      <WsCard
        title={`Filtro de palabras (${settings.wordFilter.length})`}
        hint="En temas, respuestas y mensajes privados. Censurar: la palabra sale con asteriscos. Bloquear: el mensaje no se publica. Se buscan palabras completas, sin distinguir mayúsculas."
      >
      <div className="form">
      {settings.wordFilter.length === 0 && <p className="muted small-text">El filtro está vacío.</p>}
      {settings.wordFilter.map((entry, index) => (
        <div key={index} className="word-filter-row">
          <input
            aria-label="Palabra"
            required
            maxLength={60}
            value={entry.palabra}
            onChange={(e) => patch({ wordFilter: settings.wordFilter.map((item, i) => (i === index ? { ...item, palabra: e.target.value } : item)) })}
          />
          <select
            aria-label="Qué hacer"
            value={entry.accion}
            onChange={(e) =>
              patch({ wordFilter: settings.wordFilter.map((item, i) => (i === index ? { ...item, accion: e.target.value as 'censurar' | 'bloquear' } : item)) })
            }
          >
            <option value="censurar">Censurar</option>
            <option value="bloquear">Bloquear</option>
          </select>
          <button type="button" className="secondary small" onClick={() => patch({ wordFilter: settings.wordFilter.filter((_, i) => i !== index) })}>
            Quitar
          </button>
        </div>
      ))}
      <div className="word-filter-row">
        <input aria-label="Palabra nueva" maxLength={60} placeholder="Palabra o expresión" value={newWord} onChange={(e) => setNewWord(e.target.value)} />
        <span />
        <button
          type="button"
          className="secondary small"
          disabled={!newWord.trim()}
          onClick={() => {
            patch({ wordFilter: [...settings.wordFilter, { palabra: newWord.trim(), accion: 'censurar' }] });
            setNewWord('');
          }}
        >
          Añadir
        </button>
      </div>
      </div>
      </WsCard>
    </form>
    </WsPane>
  );
}

/**
 * /moderacion: reportes (de los foros que modera quien mira; los de perfiles y privados, solo para
 * quien gestiona la moderación) y, para quien gestiona, sanciones y advertencias, historial y
 * ajustes (motivos de reporte, avisos, ocultar automático y filtro de palabras).
 */
export function ModerationPage({ session }: { session: Session }) {
  const [summary, setSummary] = useState<ModerationSummary | undefined>();
  const [tab, setTab] = useState<Tab>('reportes');
  const [error, setError] = useState<string | undefined>();

  const loadSummary = useCallback(async () => {
    const result = await api<ModerationSummary>('/moderation/summary');
    if (!result.ok) return setError(result.message);
    setSummary(result.data);
  }, []);

  useEffect(() => {
    void loadSummary();
    document.title = 'Moderación';
  }, [loadSummary]);

  const tabs = useMemo((): WsTab<Tab>[] => {
    const list: WsTab<Tab>[] = [{ key: 'reportes', label: 'Reportes', badge: summary?.openReports }];
    if (summary?.canManage) list.push({ key: 'sanciones', label: 'Sanciones' }, { key: 'historial', label: 'Historial' }, { key: 'ajustes', label: 'Ajustes' });
    return list;
  }, [summary]);

  const help = (
    <>
      <p>
        <strong>Reportes</strong>: los de los foros que moderas (los de perfiles y mensajes privados, solo para quien gestiona la moderación).
        Elige uno de la lista, mira qué se reporta y márcalo como resuelto o descártalo.
      </p>
      {summary?.canManage && (
        <>
          <p>
            <strong>Sanciones</strong>: advertir (queda en el historial), silenciar (puede leer pero no publicar) o expulsar. La persona recibe
            un aviso con el motivo.
          </p>
          <p>
            <strong>Historial</strong>: todo lo que ha hecho el equipo de moderación. <strong>Ajustes</strong>: motivos de reporte, avisos,
            ocultar automático y filtro de palabras.
          </p>
        </>
      )}
    </>
  );

  return (
    <Workspace
      title="Moderación"
      help={help}
      tabs={summary?.canModerate ? tabs : undefined}
      tab={tab}
      onTab={setTab}
      extra={summary && summary.openReports > 0 ? <span className="ws-chip alert">{summary.openReports} {summary.openReports === 1 ? 'reporte abierto' : 'reportes abiertos'}</span> : undefined}
    >
      {!summary ? (
        <WsLoading error={error} />
      ) : !summary.canModerate ? (
        <WsPage>
          <WsEmpty title="No moderas ningún foro de esta comunidad" />
        </WsPage>
      ) : (
        <>
          {tab === 'reportes' && (
            <ReportsTab
              onChanged={() => {
                void loadSummary();
                refreshModerationSummary();
              }}
            />
          )}
          {tab === 'sanciones' && summary.canManage && <SanctionsTab session={session} />}
          {tab === 'historial' && summary.canManage && <LogTab />}
          {tab === 'ajustes' && summary.canManage && <SettingsTab />}
        </>
      )}
    </Workspace>
  );
}

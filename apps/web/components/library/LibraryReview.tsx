'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  api,
  LIBRARY_KIND_LABELS,
  type LibraryPendingVersion,
  type LibraryReport,
  type LibraryResource,
  type LibraryStatus,
  type LibraryVersionSummary,
} from '../../lib/api';
import { formatDate } from '../../lib/format';
import { VersionCompare } from './VersionCompare';

/**
 * Panel central › Biblioteca: la cola de revisión (extensiones y lo que lleva JavaScript), los
 * reportes y todos los recursos para bloquearlos o destacarlos. Solo la propietaria.
 */

type View = 'cola' | 'reportes' | 'recursos';

interface Reviewing {
  version: LibraryVersionSummary & { files: { path: string; content: string }[] };
  resource: LibraryResource;
}

function CodeReview({ versionId, onClose, onReviewed }: { versionId: string; onClose: () => void; onReviewed: () => void }) {
  const [data, setData] = useState<Reviewing | null>(null);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<'cambios' | 'todo'>('cambios');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void api<Reviewing>(`/platform/library/versions/${versionId}`).then((result) => {
      if (result.ok) setData(result.data);
      else setError(result.message);
    });
  }, [versionId]);

  async function review(approve: boolean) {
    if (!approve && !note.trim() && !window.confirm('¿Rechazarla sin nota? Su autor no sabrá qué cambiar.')) return;
    const result = await api(`/platform/library/versions/${versionId}/review`, { method: 'POST', body: { approve, note } });
    if (result.ok) onReviewed();
    else setError(result.message);
  }

  if (!data) return error ? <p className="error">{error}</p> : <p className="notice">Cargando el código…</p>;
  const file = data.version.files[selected];
  return (
    <div className="card library-review">
      <div className="row-actions">
        <button type="button" className="secondary small" onClick={onClose}>
          ← Volver a la cola
        </button>
      </div>
      <h3>
        {data.resource.name} <span className="muted">v{data.version.label}</span>
      </h3>
      <p className="muted small-text">
        {LIBRARY_KIND_LABELS[data.resource.kind]} de {data.resource.authorName ?? 'una cuenta borrada'}
        {data.resource.originCommunityName && ` (${data.resource.originCommunityName})`} · {data.version.fileCount} archivos
      </p>
      {data.version.changelog && <p className="library-pre">{data.version.changelog}</p>}
      {error && <p className="error">{error}</p>}
      <nav className="explorer-tabs" aria-label="Qué ver">
        <button type="button" className={mode === 'cambios' ? 'small' : 'secondary small'} aria-pressed={mode === 'cambios'} onClick={() => setMode('cambios')}>
          Cambios respecto a la última aprobada
        </button>
        <button type="button" className={mode === 'todo' ? 'small' : 'secondary small'} aria-pressed={mode === 'todo'} onClick={() => setMode('todo')}>
          Todos los archivos
        </button>
      </nav>
      {mode === 'cambios' ? (
        <VersionCompare url={`/platform/library/versions/${versionId}/diff`} />
      ) : (
        <div className="library-code">
          <ul>
            {data.version.files.map((f, index) => (
              <li key={f.path}>
                <button type="button" className={index === selected ? 'small' : 'secondary small'} onClick={() => setSelected(index)}>
                  {f.path}
                </button>
              </li>
            ))}
          </ul>
          <pre>{file?.content ?? ''}</pre>
        </div>
      )}
      <label>
        Nota para su autor (se ve en su ficha)
        <textarea rows={2} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="row-actions">
        <button type="button" onClick={() => void review(true)}>
          Aprobar
        </button>
        <button type="button" className="danger" onClick={() => void review(false)}>
          Rechazar
        </button>
      </div>
    </div>
  );
}

export function LibraryReview() {
  const [view, setView] = useState<View>('cola');
  const [pending, setPending] = useState<LibraryPendingVersion[] | null>(null);
  const [reports, setReports] = useState<LibraryReport[] | null>(null);
  const [resources, setResources] = useState<LibraryResource[] | null>(null);
  const [status, setStatus] = useState<'' | LibraryStatus>('');
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    if (view === 'cola') {
      const result = await api<{ versions: LibraryPendingVersion[] }>('/platform/library/pending');
      if (result.ok) setPending(result.data.versions);
      else setError(result.message);
    } else if (view === 'reportes') {
      const result = await api<{ reports: LibraryReport[] }>('/platform/library/reports');
      if (result.ok) setReports(result.data.reports);
      else setError(result.message);
    } else {
      const result = await api<{ resources: LibraryResource[] }>(`/platform/library/resources${status ? `?estado=${status}` : ''}`);
      if (result.ok) setResources(result.data.resources);
      else setError(result.message);
    }
  }, [view, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body: unknown, method: 'PATCH' | 'POST' = 'PATCH') {
    const result = await api(path, { method, body });
    if (result.ok) await load();
    else setError(result.message);
  }

  return (
    <section>
      <h2>Biblioteca</h2>
      <nav className="explorer-tabs" aria-label="Biblioteca">
        {(
          [
            ['cola', pending && pending.length > 0 ? `Por revisar (${pending.length})` : 'Por revisar'],
            ['reportes', 'Reportes'],
            ['recursos', 'Recursos'],
          ] as [View, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={view === key ? 'small' : 'secondary small'}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              setReviewing(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && <p className="error">{error}</p>}

      {view === 'cola' &&
        (reviewing ? (
          <CodeReview
            versionId={reviewing}
            onClose={() => setReviewing(null)}
            onReviewed={() => {
              setReviewing(null);
              void load();
            }}
          />
        ) : !pending ? (
          <p className="notice">Cargando…</p>
        ) : pending.length === 0 ? (
          <p className="muted">No hay nada esperando revisión.</p>
        ) : (
          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Recurso</th>
                  <th>Tipo</th>
                  <th>Versión</th>
                  <th>Autor</th>
                  <th>Enviada</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pending.map((version) => (
                  <tr key={version.id}>
                    <td>{version.resourceName}</td>
                    <td>{LIBRARY_KIND_LABELS[version.resourceKind]}</td>
                    <td>
                      {version.label} <span className="muted small-text">({version.paths.length} archivos)</span>
                    </td>
                    <td>{version.authorName ?? '—'}</td>
                    <td>{formatDate(version.createdAt)}</td>
                    <td>
                      <button type="button" className="secondary small" onClick={() => setReviewing(version.id)}>
                        Revisar el código
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {view === 'reportes' &&
        (!reports ? (
          <p className="notice">Cargando…</p>
        ) : reports.length === 0 ? (
          <p className="muted">No hay reportes abiertos.</p>
        ) : (
          <div className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Recurso</th>
                  <th>Motivo</th>
                  <th>Quién</th>
                  <th>Cuándo</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reports.map((report) => (
                  <tr key={report.id}>
                    <td>
                      {report.resourceName}
                      {report.resourceStatus === 'bloqueado' && <span className="badge suspended">Bloqueado</span>}
                    </td>
                    <td className="library-pre">{report.reason}</td>
                    <td>
                      {report.reporterName ?? '—'}
                      {report.communityName && <span className="muted small-text"> ({report.communityName})</span>}
                    </td>
                    <td>{formatDate(report.createdAt)}</td>
                    <td className="row-actions">
                      {report.resourceStatus !== 'bloqueado' && (
                        <button
                          type="button"
                          className="danger small"
                          onClick={() => void act(`/platform/library/resources/${report.resourceId}/status`, { status: 'bloqueado' })}
                        >
                          Bloquear recurso
                        </button>
                      )}
                      <button type="button" className="secondary small" onClick={() => void act(`/platform/library/reports/${report.id}/close`, undefined, 'POST')}>
                        Cerrar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {view === 'recursos' && (
        <>
          <label className="inline-check">
            Estado{' '}
            <select value={status} onChange={(event) => setStatus(event.target.value as '' | LibraryStatus)}>
              <option value="">Todos</option>
              <option value="activo">Publicados</option>
              <option value="retirado">Retirados por su autor</option>
              <option value="bloqueado">Bloqueados</option>
            </select>
          </label>
          {!resources ? (
            <p className="notice">Cargando…</p>
          ) : resources.length === 0 ? (
            <p className="muted">No hay recursos.</p>
          ) : (
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Recurso</th>
                    <th>Tipo</th>
                    <th>Autor</th>
                    <th>Versión</th>
                    <th>Instalado en</th>
                    <th>Estado</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {resources.map((resource) => (
                    <tr key={resource.id}>
                      <td>
                        {resource.name}
                        {resource.featured && <span className="badge new">Destacado</span>}
                        {resource.openReports > 0 && <span className="badge suspended">{resource.openReports} reportes</span>}
                      </td>
                      <td>{LIBRARY_KIND_LABELS[resource.kind]}</td>
                      <td>{resource.authorName ?? '—'}</td>
                      <td>
                        {resource.latestLabel ?? '—'}
                        {resource.pendingVersions > 0 && <span className="badge neutral">Pendiente</span>}
                      </td>
                      <td>{resource.installCount}</td>
                      <td>{resource.status}</td>
                      <td className="row-actions">
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => void act(`/platform/library/resources/${resource.id}/featured`, { featured: !resource.featured })}
                        >
                          {resource.featured ? 'Quitar de destacados' : 'Destacar'}
                        </button>
                        {resource.status === 'bloqueado' ? (
                          <button
                            type="button"
                            className="secondary small"
                            onClick={() => void act(`/platform/library/resources/${resource.id}/status`, { status: 'activo' })}
                          >
                            Desbloquear
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="danger small"
                            onClick={() => void act(`/platform/library/resources/${resource.id}/status`, { status: 'bloqueado' })}
                          >
                            Bloquear
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

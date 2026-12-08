'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  LIBRARY_KIND_LABELS,
  LIBRARY_LICENSES,
  type CustomizationEnvironment,
  type CustomizationListing,
  type InstalledExtension,
  type LibraryDetail,
  type LibraryEntry,
  type LibraryInstall,
  type LibraryInstallOutcome,
  type LibraryKind,
  type LibraryUpdateCheck,
  type LibraryVersionSummary,
} from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Icon } from '../Icon';
import { VersionCompare } from './VersionCompare';
import { Workspace, WsCard, WsEmpty, WsLoading, WsPane, useWs, type WsTab } from '../admin/Workspace';

/**
 * Biblioteca comunitaria (Administración › Biblioteca). Explorar lo que comparten otras
 * comunidades, instalarlo como copia (con aviso de versiones nuevas), y publicar temas, plantillas
 * sueltas y extensiones propias. Lo que lleva JavaScript espera la revisión de la plataforma.
 */

type Tab = 'explorar' | 'instalados' | 'mios' | 'publicar';

interface Access {
  customization: boolean;
  extensions: boolean;
}

interface Catalog {
  resources: LibraryEntry[];
  total: number;
  pageSize: number;
  access: Access;
}

const REVIEW_LABELS: Record<LibraryVersionSummary['reviewStatus'], string> = {
  aprobada: 'Aprobada',
  pendiente: 'Esperando revisión',
  rechazada: 'Rechazada',
};

const STATUS_LABELS = { activo: 'Publicado', retirado: 'Retirado', bloqueado: 'Bloqueado por la plataforma' } as const;

function sizeLabel(chars: number): string {
  return chars < 1000 ? `${chars} caracteres` : `${(chars / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} mil caracteres`;
}

function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugify(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'recurso'
  );
}

function ResourceCard({ resource, onOpen }: { resource: LibraryEntry; onOpen: () => void }) {
  const hasUpdate = resource.installedVersion !== null && resource.latestVersion > resource.installedVersion;
  return (
    <article className="card library-card">
      {resource.previewUrls[0] && (
        <button type="button" className="library-thumb" onClick={onOpen} aria-label={`Ver ${resource.name}`}>
          <img src={resource.previewUrls[0]} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </button>
      )}
      <div className="library-card-body">
        <p className="library-kind">
          {LIBRARY_KIND_LABELS[resource.kind]}
          {resource.featured && <span className="badge new">Destacado</span>}
        </p>
        <h3>
          <button type="button" className="link-button" onClick={onOpen}>
            {resource.name}
          </button>
        </h3>
        {resource.summary && <p className="muted">{resource.summary}</p>}
        <p className="muted small-text">
          {resource.authorName ?? 'Cuenta borrada'}
          {resource.latestLabel && ` · v${resource.latestLabel}`} · {resource.installCount}{' '}
          {resource.installCount === 1 ? 'comunidad' : 'comunidades'}
        </p>
        {resource.tags.length > 0 && (
          <p className="library-tags">
            {resource.tags.map((tag) => (
              <span key={tag} className="badge neutral">
                {tag}
              </span>
            ))}
          </p>
        )}
        {resource.installedVersion !== null && (
          <p className="small-text">{hasUpdate ? <span className="badge new">Versión nueva</span> : <span className="badge active">Instalado</span>}</p>
        )}
      </div>
    </article>
  );
}

// ---------- Explorar ----------

function ExploreTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [kind, setKind] = useState<'' | LibraryKind>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<'recientes' | 'populares' | 'nombre'>('populares');
  const [featured, setFeatured] = useState(false);
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams({ orden: order, pagina: String(page) });
    if (kind) params.set('tipo', kind);
    if (query) params.set('buscar', query);
    if (featured) params.set('destacados', '1');
    let cancelled = false;
    void api<Catalog>(`/library?${params.toString()}`).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setCatalog(result.data);
        setError('');
      } else setError(result.message);
    });
    return () => {
      cancelled = true;
    };
  }, [kind, query, order, featured, page]);

  const pages = catalog ? Math.max(1, Math.ceil(catalog.total / catalog.pageSize)) : 1;

  return (
    <WsPane
      title="Explorar"
      meta={catalog ? `${catalog.total} ${catalog.total === 1 ? 'recurso' : 'recursos'}` : undefined}
      actions={
      <form
        className="library-filters ws-filters"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          setPage(1);
          setQuery(search.trim());
        }}
      >
        <input
          className="search-input"
          type="search"
          placeholder="Buscar por nombre, resumen o etiqueta"
          value={search}
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          value={kind}
          aria-label="Tipo"
          onChange={(event) => {
            setKind(event.target.value as '' | LibraryKind);
            setPage(1);
          }}
        >
          <option value="">Todos los tipos</option>
          <option value="tema">Temas</option>
          <option value="plantillas">Plantillas</option>
          <option value="iconos">Iconos</option>
          <option value="extension">Extensiones</option>
        </select>
        <select value={order} aria-label="Orden" onChange={(event) => setOrder(event.target.value as typeof order)}>
          <option value="populares">Más instalados</option>
          <option value="recientes">Recientes</option>
          <option value="nombre">Por nombre</option>
        </select>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={featured}
            onChange={(event) => {
              setFeatured(event.target.checked);
              setPage(1);
            }}
          />{' '}
          Solo destacados
        </label>
        <button type="submit" className="small">
          Buscar
        </button>
      </form>
      }
    >
      {error && <p className="error">{error}</p>}
      {!catalog && !error && <p className="ws-muted">Cargando…</p>}
      {catalog && catalog.resources.length === 0 && (
        <WsEmpty title={query || kind || featured ? 'No hay nada con esos filtros' : 'La biblioteca está vacía'}>
          {!(query || kind || featured) && <p>¡Sé la primera en compartir algo desde «Publicar»!</p>}
        </WsEmpty>
      )}
      {catalog && catalog.resources.length > 0 && (
        <div className="library-grid">
          {catalog.resources.map((resource) => (
            <ResourceCard key={resource.id} resource={resource} onOpen={() => onOpen(resource.id)} />
          ))}
        </div>
      )}
      {pages > 1 && (
        <nav className="row-actions library-pages" aria-label="Páginas">
          <button type="button" className="secondary small" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </button>
          <span className="muted">
            Página {page} de {pages}
          </span>
          <button type="button" className="secondary small" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Siguiente
          </button>
        </nav>
      )}
    </WsPane>
  );
}

// ---------- Ficha de un recurso ----------

function InstallResult({ outcome }: { outcome: LibraryInstallOutcome }) {
  return (
    <div className="success">
      <p>
        Instalada la versión {outcome.install.versionLabel ?? outcome.install.versionNumber}
        {outcome.install.environmentName && ` en el tema «${outcome.install.environmentName}»`}
        {outcome.install.extensionKey && ` (extensión «${outcome.install.extensionKey}»)`}.
      </p>
      {outcome.files && (
        <p className="small-text">
          {outcome.files.created} archivos nuevos, {outcome.files.updated} cambiados, {outcome.files.unchanged} iguales.
          {outcome.install.kind === 'tema' && ' Pruébalo con la vista previa en Personalización antes de publicarlo.'}
          {(outcome.install.kind === 'plantillas' || outcome.install.kind === 'iconos') &&
            ' Quedan en el borrador: publícalos en Personalización cuando quieras.'}
        </p>
      )}
      {outcome.files && outcome.files.errors.length > 0 && (
        <ul className="error small-text">
          {outcome.files.errors.map((error) => (
            <li key={error.path}>
              {error.path}: {error.message}
            </li>
          ))}
        </ul>
      )}
      {outcome.install.kind === 'extension' &&
        (outcome.disabledForReview && outcome.disabledForReview.length > 0 ? (
          <p className="small-text">Se ha desactivado porque pide permisos nuevos ({outcome.disabledForReview.join(', ')}): revísala en Extensiones.</p>
        ) : (
          <p className="small-text">Las extensiones se instalan desactivadas: actívala y configúrala en Extensiones.</p>
        ))}
    </div>
  );
}

function UpdatePanel({ resourceId, onDone }: { resourceId: string; onDone: (outcome: LibraryInstallOutcome) => void }) {
  const [check, setCheck] = useState<LibraryUpdateCheck | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    void api<{ check: LibraryUpdateCheck }>(`/library/${resourceId}/update`).then((result) => {
      if (result.ok) setCheck(result.data.check);
      else setError(result.message);
    });
  }, [resourceId]);

  async function apply() {
    setBusy(true);
    const result = await api<LibraryInstallOutcome>(`/library/${resourceId}/update`, { method: 'POST' });
    setBusy(false);
    if (result.ok) onDone(result.data);
    else setError(result.message);
  }

  if (error) return <p className="error">{error}</p>;
  if (!check) return <p className="notice">Comprobando la actualización…</p>;
  return (
    <div className="card library-update">
      <h4>
        Actualizar de {check.from.label ?? check.from.number} a {check.to.label ?? check.to.number}
      </h4>
      {check.changes.map((change) => (
        <div key={change.number} className="library-change">
          <strong>v{change.label}</strong> <span className="muted small-text">{formatDate(change.createdAt)}</span>
          {change.changelog ? <p className="library-pre">{change.changelog}</p> : <p className="muted small-text">Sin notas.</p>}
        </div>
      ))}
      {check.target === null && <p className="notice">Lo que se instaló ya no existe: se volverá a instalar.</p>}
      {check.modified.length > 0 && (
        <div className="notice">
          <p>Estos archivos los habéis cambiado desde que se instaló y se sobrescribirán (podrás recuperar vuestra versión desde su historial):</p>
          <ul>
            {check.modified.map((path) => (
              <li key={path}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {check.newPermissions.length > 0 && (
        <p className="notice">Pide permisos nuevos ({check.newPermissions.join(', ')}). Si está activa, se desactivará hasta que la revises.</p>
      )}
      {showCode && (
        <VersionCompare url={`/library/${resourceId}/diff?desde=${check.from.number}&hasta=${check.to.number}`} onClose={() => setShowCode(false)} />
      )}
      <div className="row-actions">
        <button type="button" disabled={busy} onClick={() => void apply()}>
          {busy ? 'Actualizando…' : 'Actualizar'}
        </button>
        {!showCode && (
          <button type="button" className="secondary" onClick={() => setShowCode(true)}>
            Ver los cambios en el código
          </button>
        )}
      </div>
    </div>
  );
}

function ResourceDetailView({ id, onBack, onEdit }: { id: string; onBack: () => void; onEdit: (detail: LibraryDetail) => void }) {
  const [detail, setDetail] = useState<LibraryDetail | null>(null);
  const [error, setError] = useState('');
  const { notify } = useWs();
  const setMessage = (text: string) => text && notify(text);
  const [outcome, setOutcome] = useState<LibraryInstallOutcome | null>(null);
  const [themeName, setThemeName] = useState('');
  const [environments, setEnvironments] = useState<CustomizationEnvironment[]>([]);
  const [environmentId, setEnvironmentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const [comparing, setComparing] = useState<number | null>(null);

  const load = useCallback(async () => {
    const result = await api<LibraryDetail>(`/library/${id}`);
    if (result.ok) {
      setDetail(result.data);
      setThemeName((current) => current || result.data.resource.name.slice(0, 60));
      if ((result.data.resource.kind === 'plantillas' || result.data.resource.kind === 'iconos') && result.data.canInstall) {
        const envs = await api<{ environments: CustomizationEnvironment[] }>('/customization/environments');
        if (envs.ok) setEnvironments(envs.data.environments);
      }
    } else setError(result.message);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function installNow() {
    if (!detail) return;
    setBusy(true);
    setError('');
    const body =
      detail.resource.kind === 'tema' ? { environmentName: themeName.trim() || undefined } : (detail.resource.kind === 'plantillas' || detail.resource.kind === 'iconos') && environmentId
          ? { environmentId }
          : {};
    const result = await api<LibraryInstallOutcome>(`/library/${id}/install`, { method: 'POST', body });
    setBusy(false);
    if (result.ok) {
      setOutcome(result.data);
      await load();
    } else setError(result.message);
  }

  async function forget() {
    if (!window.confirm('Lo instalado se queda donde está, pero dejarás de recibir avisos de versiones nuevas. ¿Seguir?')) return;
    const result = await api(`/library/${id}/install`, { method: 'DELETE' });
    if (result.ok) {
      setOutcome(null);
      setMessage('Vínculo olvidado.');
      await load();
    } else setError(result.message);
  }

  async function download(number?: number) {
    if (!detail) return;
    const result = await api<{ label: string }>(`/library/${id}/download${number ? `?version=${number}` : ''}`);
    if (result.ok) downloadJson(`${slugify(detail.resource.name)}-${result.data.label}.json`, result.data);
    else setError(result.message);
  }

  async function report(event: FormEvent) {
    event.preventDefault();
    const result = await api(`/library/${id}/report`, { method: 'POST', body: { reason } });
    if (result.ok) {
      setReporting(false);
      setReason('');
      setMessage('Gracias: la plataforma lo revisará.');
    } else setError(result.message);
  }

  async function setStatus(status: 'activo' | 'retirado') {
    const result = await api(`/library/${id}/status`, { method: 'PATCH', body: { status } });
    if (result.ok) await load();
    else setError(result.message);
  }

  const back = (
    <button type="button" className="secondary small ws-with-icon" onClick={onBack}>
      <Icon name="arrow-left" size={14} /> Volver
    </button>
  );

  if (!detail) {
    return (
      <WsPane title="Cargando…" actions={back}>
        {error ? <p className="error">{error}</p> : <p className="ws-muted">Cargando…</p>}
      </WsPane>
    );
  }

  const { resource, install } = detail;
  const hasUpdate = install !== null && resource.status === 'activo' && resource.latestVersion > install.versionNumber;

  return (
    <WsPane
      title={resource.name}
      meta={
        <>
          {LIBRARY_KIND_LABELS[resource.kind]}
          {resource.featured && <span className="badge new">Destacado</span>}
          {resource.mine && <span className="badge neutral">{STATUS_LABELS[resource.status]}</span>}
        </>
      }
      actions={back}
    >
    <div className="library-detail ws-page">
      <header className="library-detail-head">
        {resource.summary && <p>{resource.summary}</p>}
        <p className="muted small-text">
          De {resource.authorName ?? 'una cuenta borrada'}
          {resource.originCommunityName && ` (${resource.originCommunityName})`} · Licencia {resource.license} · {resource.installCount}{' '}
          {resource.installCount === 1 ? 'comunidad lo usa' : 'comunidades lo usan'}
          {resource.extensionKey && ` · id ${resource.extensionKey}`}
        </p>
      </header>

      {error && <p className="error">{error}</p>}
      {outcome && <InstallResult outcome={outcome} />}

      <section className="ws-card library-actions">
        {install ? (
          <>
            <p>
              Instalado: versión {install.versionLabel ?? install.versionNumber}
              {install.environmentName && ` en el tema «${install.environmentName}»`}
              {install.extensionKey && ` como extensión «${install.extensionKey}»`}
              {install.environmentId === null && install.kind !== 'extension' && ' (el tema donde se instaló ya no existe)'}.
            </p>
            {hasUpdate && !updating && (
              <button type="button" onClick={() => setUpdating(true)}>
                Ver la versión nueva ({resource.latestLabel})
              </button>
            )}
            {updating && (
              <UpdatePanel
                resourceId={id}
                onDone={(done) => {
                  setUpdating(false);
                  setOutcome(done);
                  void load();
                }}
              />
            )}
            <div className="row-actions">
              <button type="button" className="secondary small" onClick={() => void forget()}>
                Olvidar el vínculo
              </button>
            </div>
          </>
        ) : detail.canInstall ? (
          <>
            {resource.kind === 'tema' && (
              <label>
                Se instala como un tema nuevo (copia del principal con estos archivos encima), para probarlo antes de publicarlo. Nombre:
                <input value={themeName} maxLength={60} onChange={(event) => setThemeName(event.target.value)} />
              </label>
            )}
            {(resource.kind === 'plantillas' || resource.kind === 'iconos') && (
              <label>
                {resource.kind === 'iconos' ? 'Copiar los iconos (carpeta icons/) en el tema:' : 'Copiar los archivos en el tema:'}
                <select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                  <option value="">Principal (borrador)</option>
                  {environments
                    .filter((environment) => !environment.isMain)
                    .map((environment) => (
                      <option key={environment.id} value={environment.id}>
                        {environment.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {resource.kind === 'extension' && <p className="muted">Se instala desactivada; luego la activas y configuras en Extensiones.</p>}
            <div className="row-actions">
              <button type="button" disabled={busy} onClick={() => void installNow()}>
                {busy ? 'Instalando…' : 'Instalar'}
              </button>
              <button type="button" className="secondary" onClick={() => void download()}>
                Descargar
              </button>
            </div>
          </>
        ) : (
          <div className="row-actions">
            {resource.latestVersion === 0 ? (
              <p className="muted">Todavía no hay ninguna versión aprobada.</p>
            ) : resource.status !== 'activo' ? (
              <p className="muted">No está disponible en la biblioteca.</p>
            ) : (
              <p className="muted">
                Para instalarlo necesitas el permiso de {resource.kind === 'extension' ? 'gestionar las extensiones' : 'editar la personalización'}.
              </p>
            )}
          </div>
        )}
      </section>

      {resource.mine && (
        <section className="ws-card library-author">
          <h3>Tu recurso</h3>
          <div className="row-actions">
            <button type="button" className="secondary small" onClick={() => onEdit(detail)}>
              Editar datos o publicar una versión nueva
            </button>
            {resource.status === 'activo' && (
              <button type="button" className="secondary small" onClick={() => void setStatus('retirado')}>
                Retirar de la biblioteca
              </button>
            )}
            {resource.status === 'retirado' && (
              <button type="button" className="secondary small" onClick={() => void setStatus('activo')}>
                Volver a publicarlo
              </button>
            )}
          </div>
          {resource.openReports > 0 && <p className="notice">Tiene {resource.openReports} reportes abiertos.</p>}
        </section>
      )}

      {resource.previewUrls.length > 0 && (
        <section className="library-previews">
          {resource.previewUrls.map((url) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer">
              <img src={url} alt={`Captura de ${resource.name}`} loading="lazy" referrerPolicy="no-referrer" />
            </a>
          ))}
        </section>
      )}

      {resource.description && <section className="ws-card library-pre">{resource.description}</section>}

      {resource.tags.length > 0 && (
        <p className="library-tags">
          {resource.tags.map((tag) => (
            <span key={tag} className="badge neutral">
              {tag}
            </span>
          ))}
        </p>
      )}

      <section className="ws-card">
        <h3>Qué trae</h3>
        <ul className="library-paths">
          {detail.paths.map((path) => (
            <li key={path}>
              <code>{path}</code>
            </li>
          ))}
        </ul>
      </section>

      <section className="ws-card">
        <h3>Versiones</h3>
        <ul className="library-versions">
          {detail.versions.map((version, index) => (
            <li key={version.id}>
              <div>
                <strong>v{version.label}</strong> <span className="muted small-text">{formatDate(version.createdAt)} · {version.fileCount} archivos · {sizeLabel(version.size)}</span>
                {version.hasScripts && <span className="badge neutral">Con JavaScript</span>}
                {resource.mine && <span className={`badge ${version.reviewStatus === 'aprobada' ? 'active' : version.reviewStatus === 'pendiente' ? 'neutral' : 'suspended'}`}>{REVIEW_LABELS[version.reviewStatus]}</span>}
              </div>
              {version.changelog && <p className="library-pre small-text">{version.changelog}</p>}
              {version.reviewNote && <p className="notice small-text">Nota de la revisión: {version.reviewNote}</p>}
              <div className="row-actions">
                {(version.reviewStatus === 'aprobada' || resource.mine) && (
                  <button type="button" className="secondary small" onClick={() => void download(version.number)}>
                    Descargar
                  </button>
                )}
                {index < detail.versions.length - 1 && comparing !== version.number && (
                  <button type="button" className="secondary small" onClick={() => setComparing(version.number)}>
                    Ver cambios respecto a la v{detail.versions[index + 1]!.label}
                  </button>
                )}
              </div>
              {comparing === version.number && <VersionCompare url={`/library/${id}/diff?hasta=${version.number}`} onClose={() => setComparing(null)} />}
            </li>
          ))}
        </ul>
      </section>

      {!resource.mine && (
        <section>
          {reporting ? (
            <form className="ws-card form" onSubmit={(event) => void report(event)}>
              <label>
                ¿Qué pasa con este recurso?
                <textarea value={reason} minLength={3} maxLength={1000} required onChange={(event) => setReason(event.target.value)} />
              </label>
              <div className="row-actions">
                <button type="submit" className="small">
                  Enviar reporte
                </button>
                <button type="button" className="secondary small" onClick={() => setReporting(false)}>
                  Cancelar
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="secondary small" onClick={() => setReporting(true)}>
              Reportar
            </button>
          )}
        </section>
      )}
    </div>
    </WsPane>
  );
}

// ---------- Instalados ----------

function InstalledTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [installs, setInstalls] = useState<LibraryInstall[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void api<{ installs: LibraryInstall[] }>('/library/installed').then((result) => {
      if (result.ok) setInstalls(result.data.installs);
      else setError(result.message);
    });
  }, []);

  if (!installs) return <WsLoading error={error || undefined} />;
  const updates = installs.filter((install) => install.hasUpdate).length;
  if (installs.length === 0)
    return (
      <WsPane title="Instalados">
        <WsEmpty title="Todavía no habéis instalado nada de la biblioteca">
          <p>Busca temas, plantillas y extensiones en «Explorar».</p>
        </WsEmpty>
      </WsPane>
    );
  return (
    <WsPane
      title="Instalados"
      meta={updates > 0 ? (updates === 1 ? '1 recurso con versión nueva' : `${updates} recursos con versión nueva`) : `${installs.length} recursos`}
    >
      <WsCard>
      <div className="ws-table">
        <table>
          <thead>
            <tr>
              <th>Recurso</th>
              <th>Tipo</th>
              <th>Dónde</th>
              <th>Versión</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {installs.map((install) => (
              <tr key={install.id}>
                <td>{install.resourceName}</td>
                <td>{LIBRARY_KIND_LABELS[install.kind]}</td>
                <td>{install.extensionKey ? `Extensión «${install.extensionKey}»` : install.environmentName ? `Tema «${install.environmentName}»` : '—'}</td>
                <td>
                  {install.versionLabel ?? install.versionNumber}
                  {install.hasUpdate && <span className="badge new">Nueva: {install.latestLabel}</span>}
                  {install.resourceStatus !== 'activo' && <span className="badge neutral">Ya no está en la biblioteca</span>}
                </td>
                <td>
                  <button type="button" className="secondary small" onClick={() => onOpen(install.resourceId)}>
                    {install.hasUpdate ? 'Actualizar' : 'Ver'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </WsCard>
    </WsPane>
  );
}

// ---------- Mis recursos ----------

function MineTab({ onOpen }: { onOpen: (id: string) => void }) {
  const [resources, setResources] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void api<{ resources: LibraryEntry[] }>('/library/mine').then((result) => {
      if (result.ok) setResources(result.data.resources);
      else setError(result.message);
    });
  }, []);

  if (!resources) return <WsLoading error={error || undefined} />;
  if (resources.length === 0)
    return (
      <WsPane title="Mis recursos">
        <WsEmpty title="No has compartido nada todavía">
          <p>Hazlo desde «Publicar».</p>
        </WsEmpty>
      </WsPane>
    );
  return (
    <WsPane title="Mis recursos" meta={`${resources.length} ${resources.length === 1 ? 'recurso' : 'recursos'}`}>
    <WsCard>
    <div className="ws-table">
      <table>
        <thead>
          <tr>
            <th>Recurso</th>
            <th>Tipo</th>
            <th>Estado</th>
            <th>Última aprobada</th>
            <th>Comunidades</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {resources.map((resource) => (
            <tr key={resource.id}>
              <td>{resource.name}</td>
              <td>{LIBRARY_KIND_LABELS[resource.kind]}</td>
              <td>
                {STATUS_LABELS[resource.status]}
                {resource.pendingVersions > 0 && <span className="badge neutral">Esperando revisión</span>}
                {resource.openReports > 0 && <span className="badge suspended">{resource.openReports} reportes</span>}
              </td>
              <td>{resource.latestLabel ?? '—'}</td>
              <td>{resource.installCount}</td>
              <td>
                <button type="button" className="secondary small" onClick={() => onOpen(resource.id)}>
                  Ver
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </WsCard>
    </WsPane>
  );
}

// ---------- Publicar (recurso nuevo, datos o versión nueva) ----------

interface Meta {
  name: string;
  summary: string;
  description: string;
  tags: string;
  license: string;
  previews: string;
}

function metaBody(meta: Meta) {
  return {
    name: meta.name,
    summary: meta.summary,
    description: meta.description,
    license: meta.license,
    tags: meta.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    previewUrls: meta.previews
      .split('\n')
      .map((url) => url.trim())
      .filter(Boolean),
  };
}

function SourcePicker({
  kind,
  access,
  value,
  onChange,
  fixedExtension,
}: {
  kind: LibraryKind;
  access: Access;
  value: { environmentId: string; paths: string[]; extensionKey: string };
  onChange: (next: { environmentId: string; paths: string[]; extensionKey: string }) => void;
  fixedExtension?: string | null;
}) {
  const [environments, setEnvironments] = useState<CustomizationEnvironment[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [extensions, setExtensions] = useState<InstalledExtension[]>([]);

  useEffect(() => {
    if (kind === 'extension') {
      if (!access.extensions) return;
      void api<{ extensions: InstalledExtension[] }>('/extensions').then((result) => {
        if (result.ok) setExtensions(result.data.extensions);
      });
    } else if (access.customization) {
      void api<{ environments: CustomizationEnvironment[] }>('/customization/environments').then((result) => {
        if (result.ok) setEnvironments(result.data.environments);
      });
    }
  }, [kind, access]);

  useEffect(() => {
    if ((kind !== 'plantillas' && kind !== 'iconos') || !access.customization) return;
    const query = value.environmentId ? `?entorno=${value.environmentId}` : '';
    void api<CustomizationListing>(`/customization/files${query}`).then((result) => {
      if (result.ok) {
        const paths = result.data.files.map((file) => file.path).sort();
        setFiles(kind === 'iconos' ? paths.filter((path) => path.toLowerCase().startsWith('icons/')) : paths);
      }
    });
  }, [kind, access, value.environmentId]);

  if (kind === 'extension') {
    if (!access.extensions) return <p className="error">Necesitas el permiso de gestionar las extensiones.</p>;
    const list = fixedExtension ? extensions.filter((extension) => extension.key === fixedExtension) : extensions;
    return (
      <label>
        Extensión instalada en esta comunidad (se comparte tal cual está, con la versión de su manifiesto):
        <select value={value.extensionKey} required onChange={(event) => onChange({ ...value, extensionKey: event.target.value })}>
          <option value="">Elige una…</option>
          {list.map((extension) => (
            <option key={extension.key} value={extension.key}>
              {extension.name} ({extension.key} v{extension.version})
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (!access.customization) return <p className="error">Necesitas el permiso de editar la personalización.</p>;
  return (
    <>
      <label>
        {kind === 'tema'
          ? 'Tema que se comparte (todos sus archivos, tal como están en el editor):'
          : kind === 'iconos'
            ? 'Tema del que salen los iconos (carpeta icons/):'
            : 'Tema del que salen los archivos:'}
        <select value={value.environmentId} onChange={(event) => onChange({ ...value, environmentId: event.target.value, paths: [] })}>
          {environments.map((environment) => (
            <option key={environment.id} value={environment.isMain ? '' : environment.id}>
              {environment.name}
              {environment.isMain ? ' (principal)' : ''}
            </option>
          ))}
        </select>
      </label>
      {(kind === 'plantillas' || kind === 'iconos') && (
        <fieldset className="library-file-picker">
          <legend>
            {kind === 'iconos'
              ? value.paths.length === 0
                ? `Iconos: todos (${files.length}); marca algunos para compartir solo esos`
                : `Iconos (${value.paths.length} elegidos)`
              : `Archivos (${value.paths.length} elegidos)`}
          </legend>
          {files.length === 0 && <p className="muted">{kind === 'iconos' ? 'Este tema no tiene iconos propios.' : 'Este tema no tiene archivos.'}</p>}
          {files.map((path) => (
            <label key={path} className="inline-check">
              <input
                type="checkbox"
                checked={value.paths.includes(path)}
                onChange={(event) =>
                  onChange({ ...value, paths: event.target.checked ? [...value.paths, path] : value.paths.filter((p) => p !== path) })
                }
              />{' '}
              <code>{path}</code>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}

function PublishForm({ access, editing, onDone, onBack }: { access: Access; editing: LibraryDetail | null; onDone: (id: string) => void; onBack?: () => void }) {
  const { notify } = useWs();
  const resource = editing?.resource ?? null;
  const [kind, setKind] = useState<LibraryKind>(resource?.kind ?? (access.customization ? 'tema' : 'extension'));
  const [meta, setMeta] = useState<Meta>({
    name: resource?.name ?? '',
    summary: resource?.summary ?? '',
    description: resource?.description ?? '',
    tags: resource?.tags.join(', ') ?? '',
    license: resource?.license ?? 'CC BY 4.0',
    previews: resource?.previewUrls.join('\n') ?? '',
  });
  const [source, setSource] = useState({ environmentId: '', paths: [] as string[], extensionKey: resource?.extensionKey ?? '' });
  const [label, setLabel] = useState('');
  const [changelog, setChangelog] = useState('');
  const [error, setError] = useState('');
  const setMessage = (text: string) => notify(text);
  const [busy, setBusy] = useState(false);

  function sourceBody() {
    if (kind === 'extension') return { kind, extensionKey: source.extensionKey };
    if (kind === 'plantillas') return { kind, environmentId: source.environmentId || undefined, paths: source.paths };
    if (kind === 'iconos') return { kind, environmentId: source.environmentId || undefined, paths: source.paths.length > 0 ? source.paths : undefined };
    return { kind, environmentId: source.environmentId || undefined };
  }

  function reviewNote(status: LibraryVersionSummary['reviewStatus']): string {
    return status === 'pendiente'
      ? 'Lleva JavaScript (o es una extensión), así que espera la revisión de la plataforma antes de salir en la biblioteca.'
      : 'Ya está disponible en la biblioteca.';
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const result = await api<{ resource: { id: string }; version: LibraryVersionSummary }>('/library', {
      method: 'POST',
      body: { ...metaBody(meta), source: sourceBody(), label: label.trim() || undefined, changelog },
    });
    setBusy(false);
    if (result.ok) {
      notify(`Publicado. ${reviewNote(result.data.version.reviewStatus)}`);
      onDone(result.data.resource.id);
    } else setError(result.message);
  }

  async function saveMeta(event: FormEvent) {
    event.preventDefault();
    if (!resource) return;
    setBusy(true);
    setError('');
    const result = await api(`/library/${resource.id}`, { method: 'PUT', body: metaBody(meta) });
    setBusy(false);
    if (result.ok) setMessage('Datos guardados.');
    else setError(result.message);
  }

  async function newVersion(event: FormEvent) {
    event.preventDefault();
    if (!resource) return;
    setBusy(true);
    setError('');
    const result = await api<{ version: LibraryVersionSummary }>(`/library/${resource.id}/versions`, {
      method: 'POST',
      body: { source: sourceBody(), label: label.trim() || undefined, changelog },
    });
    setBusy(false);
    if (result.ok) {
      setMessage(`Versión ${result.data.version.label} publicada. ${reviewNote(result.data.version.reviewStatus)}`);
      setChangelog('');
      setLabel('');
    } else setError(result.message);
  }

  const metaFields = (
    <>
      <label>
        Nombre
        <input value={meta.name} required maxLength={80} onChange={(event) => setMeta({ ...meta, name: event.target.value })} />
      </label>
      <label>
        Resumen (una línea)
        <input value={meta.summary} maxLength={200} onChange={(event) => setMeta({ ...meta, summary: event.target.value })} />
      </label>
      <label>
        Descripción (cómo se usa, qué variables o zonas necesita…)
        <textarea rows={6} value={meta.description} maxLength={10000} onChange={(event) => setMeta({ ...meta, description: event.target.value })} />
      </label>
      <label>
        Etiquetas, separadas por comas (como mucho 8)
        <input value={meta.tags} onChange={(event) => setMeta({ ...meta, tags: event.target.value })} placeholder="rol, oscuro, medieval" />
      </label>
      <label>
        Licencia
        <select value={meta.license} onChange={(event) => setMeta({ ...meta, license: event.target.value })}>
          {LIBRARY_LICENSES.map((license) => (
            <option key={license} value={license}>
              {license}
            </option>
          ))}
        </select>
      </label>
      <label>
        Capturas: enlaces https a imágenes alojadas fuera, una por línea (como mucho 4)
        <textarea rows={3} value={meta.previews} onChange={(event) => setMeta({ ...meta, previews: event.target.value })} />
      </label>
    </>
  );

  const versionFields = (
    <>
      <SourcePicker kind={kind} access={access} value={source} onChange={setSource} fixedExtension={resource?.extensionKey} />
      {kind !== 'extension' && (
        <label>
          Versión (opcional, p. ej. 1.2)
          <input value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} />
        </label>
      )}
      <label>
        Novedades de esta versión
        <textarea rows={3} value={changelog} maxLength={2000} onChange={(event) => setChangelog(event.target.value)} />
      </label>
    </>
  );

  if (resource) {
    return (
      <WsPane
        title={`Editar «${resource.name}»`}
        actions={
          onBack && (
            <button type="button" className="secondary small ws-with-icon" onClick={onBack}>
              <Icon name="arrow-left" size={14} /> Volver
            </button>
          )
        }
      >
      <div className="ws-page">
        {error && <p className="error">{error}</p>}
        <form className="ws-card form" onSubmit={(event) => void saveMeta(event)}>
          <h3>Datos</h3>
          {metaFields}
          <div className="row-actions">
            <button type="submit" disabled={busy}>
              Guardar los datos
            </button>
          </div>
        </form>
        <form className="ws-card form" onSubmit={(event) => void newVersion(event)}>
          <h3>Versión nueva</h3>
          {versionFields}
          <div className="row-actions">
            <button type="submit" disabled={busy}>
              Publicar la versión
            </button>
          </div>
        </form>
      </div>
      </WsPane>
    );
  }

  return (
    <WsPane
      title="Publicar en la biblioteca"
      actions={
        <button type="submit" form="library-publish" className="small" disabled={busy}>
          {busy ? 'Publicando…' : 'Publicar'}
        </button>
      }
    >
    <div className="ws-page">
    <form id="library-publish" className="ws-card form" onSubmit={(event) => void publish(event)}>
      <p className="ws-card-hint">
        Todo lo de la biblioteca es gratis para cualquier comunidad de Goblins. Los archivos salen de esta comunidad tal como están ahora. Las extensiones
        y lo que lleve JavaScript esperan la revisión de la plataforma; lo demás sale al momento.
      </p>
      {error && <p className="error">{error}</p>}
      <label>
        Qué compartes
        <select
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as LibraryKind);
            setSource({ environmentId: '', paths: [], extensionKey: '' });
          }}
        >
          {access.customization && <option value="tema">Un tema completo</option>}
          {access.customization && <option value="plantillas">Plantillas o archivos sueltos</option>}
          {access.customization && <option value="iconos">Un paquete de iconos (SVG)</option>}
          {access.extensions && <option value="extension">Una extensión</option>}
        </select>
      </label>
      {versionFields}
      {metaFields}
      <div className="row-actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Publicando…' : 'Publicar en la biblioteca'}
        </button>
      </div>
    </form>
    </div>
    </WsPane>
  );
}

// ---------- Página ----------

export function LibraryAdmin() {
  const [tab, setTab] = useState<Tab>('explorar');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LibraryDetail | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [updates, setUpdates] = useState(0);

  useEffect(() => {
    void api<Catalog>('/library?pagina=1').then((result) => {
      if (result.ok) setAccess(result.data.access);
    });
    void api<{ installs: LibraryInstall[] }>('/library/installed').then((result) => {
      if (result.ok) setUpdates(result.data.installs.filter((install) => install.hasUpdate).length);
    });
  }, [tab]);

  const tabs: WsTab<Tab>[] = [
    { key: 'explorar', label: 'Explorar' },
    { key: 'instalados', label: 'Instalados', badge: updates },
    { key: 'mios', label: 'Mis recursos' },
    { key: 'publicar', label: 'Publicar' },
  ];

  function go(next: Tab) {
    setTab(next);
    setOpenId(null);
    setEditing(null);
  }

  const help = (
    <>
      <p>
        Lo que comparten otras comunidades de Goblins: temas, plantillas sueltas, paquetes de iconos y extensiones. Al instalar algo se hace una
        copia; si sale una versión nueva, te avisamos en «Instalados».
      </p>
      <p>Los temas se instalan como un tema nuevo de Personalización, para probarlos antes de publicarlos. Las extensiones se instalan desactivadas.</p>
      <p>
        En «Publicar» compartes lo tuyo. Las extensiones y lo que lleve JavaScript esperan la revisión de la plataforma; lo demás sale al
        momento.
      </p>
    </>
  );

  return (
    <Workspace title="Biblioteca" help={help} tabs={tabs} tab={tab} onTab={go}>
      {editing && access ? (
        <PublishForm access={access} editing={editing} onDone={(id) => setOpenId(id)} onBack={() => setEditing(null)} />
      ) : openId ? (
        <ResourceDetailView id={openId} onBack={() => setOpenId(null)} onEdit={(detail) => setEditing(detail)} />
      ) : (
        <>
          {tab === 'explorar' && <ExploreTab onOpen={setOpenId} />}
          {tab === 'instalados' && <InstalledTab onOpen={setOpenId} />}
          {tab === 'mios' && <MineTab onOpen={setOpenId} />}
          {tab === 'publicar' &&
            (access ? (
              <PublishForm
                access={access}
                editing={null}
                onDone={(id) => {
                  setTab('mios');
                  setOpenId(id);
                }}
              />
            ) : (
              <WsLoading />
            ))}
        </>
      )}
    </Workspace>
  );
}

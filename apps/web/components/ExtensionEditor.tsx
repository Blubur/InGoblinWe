'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { api, type ExtensionPackage, type InstalledExtension } from '../lib/api';
import { Icon } from './Icon';
import { WsLoading, WsPane } from './admin/Workspace';

const CodeFileEditor = dynamic(() => import('./customization/CodeFileEditor'), {
  ssr: false,
  loading: () => <p className="notice">Cargando el editor…</p>,
});

type ExtensionFile = { path: string; content: string };

/** Igual que la API: manifest.json, README.md, scripts/x.js, styles/x.css, html/x.html, paginas/x.html. */
const FILE_PATH =
  /^(?:manifest\.json|README\.md|scripts\/[a-z0-9_-]{1,60}\.js|styles\/[a-z0-9_-]{1,60}\.css|html\/[a-z0-9_-]{1,60}\.html|paginas\/[a-z0-9_-]{1,30}\.html)$/;

const FOLDER_ORDER = ['manifest.json', 'README.md', 'scripts/', 'html/', 'paginas/', 'styles/'];

function rank(path: string): number {
  const index = FOLDER_ORDER.findIndex((prefix) => path === prefix || path.startsWith(prefix));
  return index === -1 ? FOLDER_ORDER.length : index;
}

function sortFiles(files: ExtensionFile[]): ExtensionFile[] {
  return [...files].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}

/** Contenido inicial de un archivo nuevo según su carpeta. */
function starter(path: string, key: string): string {
  if (path.startsWith('scripts/')) return `// Corre aislado: la API está en window.goblins (mira docs/extensiones.md).\n`;
  if (path.startsWith('styles/')) return `/* CSS de la extensión ${key} (necesita el permiso pagina.estilos). */\n`;
  if (path.startsWith('html/')) return `<div class="${key}">\n</div>\n`;
  if (path.startsWith('paginas/')) return `<p class="muted">Cargando…</p>\n`;
  return '';
}

/**
 * Editor de los archivos de una extensión instalada: lista de archivos, CodeMirror y «Guardar»,
 * que valida el paquete entero en la API y lo sustituye (como actualizar: se conservan los
 * ajustes; si pide permisos nuevos, se desactiva). Si está activa, los cambios se ven al recargar.
 */
export function ExtensionEditor({
  extension,
  onClose,
  onSaved,
}: {
  extension: InstalledExtension;
  onClose: () => void;
  /** Tras guardar (para recargar la lista); message para enseñarlo. */
  onSaved: (message: string) => Promise<void>;
}) {
  const [saved, setSaved] = useState<ExtensionFile[] | undefined>();
  const [files, setFiles] = useState<ExtensionFile[]>([]);
  const [selected, setSelected] = useState('manifest.json');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api<ExtensionPackage>(`/extensions/${extension.key}/export`).then((result) => {
      if (cancelled) return;
      if (!result.ok) return setError(result.message);
      const loaded = sortFiles(result.data.files);
      setSaved(loaded);
      setFiles(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [extension.key]);

  const dirty = useMemo(() => saved !== undefined && JSON.stringify(sortFiles(files)) !== JSON.stringify(saved), [files, saved]);
  const changed = (path: string) => {
    const before = saved?.find((file) => file.path === path);
    const now = files.find((file) => file.path === path);
    return !before || before.content !== now?.content;
  };
  const current = files.find((file) => file.path === selected);

  // Avisar al salir de la página con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function askPath(message: string, initial: string): string | undefined {
    const path = window.prompt(message, initial)?.trim();
    if (!path) return undefined;
    if (!FILE_PATH.test(path)) {
      setError(
        'Ruta no válida: scripts/<nombre>.js, styles/<nombre>.css, html/<nombre>.html, paginas/<nombre>.html o README.md (nombres en minúsculas, números, - y _)',
      );
      return undefined;
    }
    if (files.some((file) => file.path === path)) {
      setError(`Ya hay un archivo ${path}`);
      return undefined;
    }
    setError(undefined);
    return path;
  }

  function addFile() {
    const path = askPath('Ruta del archivo nuevo', 'scripts/otro.js');
    if (!path) return;
    setFiles((list) => sortFiles([...list, { path, content: starter(path, extension.key) }]));
    setSelected(path);
  }

  function renameFile() {
    if (!current || current.path === 'manifest.json') return;
    const path = askPath('Nueva ruta', current.path);
    if (!path) return;
    setFiles((list) => sortFiles(list.map((file) => (file.path === current.path ? { ...file, path } : file))));
    setSelected(path);
  }

  function deleteFile() {
    if (!current || current.path === 'manifest.json') return;
    if (!window.confirm(`¿Quitar ${current.path}? (no se borra de verdad hasta que guardes)`)) return;
    setFiles((list) => list.filter((file) => file.path !== current.path));
    setSelected('manifest.json');
  }

  async function save() {
    if (!dirty || busy) return;
    setBusy(true);
    setError(undefined);
    const body: ExtensionPackage = { format: 'goblins-extension', version: 1, files };
    const result = await api<{ extension: InstalledExtension; disabledForReview: string[] }>(`/extensions/${extension.key}`, {
      method: 'PUT',
      body,
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const sorted = sortFiles(files);
    setSaved(sorted);
    setFiles(sorted);
    const { extension: next, disabledForReview } = result.data;
    await onSaved(
      disabledForReview.length > 0
        ? `Guardada «${next.name}» ${next.version}. Pide permisos nuevos (${disabledForReview.join(', ')}), así que se ha desactivado: revísala y vuelve a activarla.`
        : `Guardada «${next.name}» ${next.version}.${next.enabled ? ' Recarga una página del foro para ver los cambios.' : ''}`,
    );
  }

  function close() {
    if (dirty && !window.confirm('Hay cambios sin guardar. ¿Cerrar y perderlos?')) return;
    onClose();
  }

  return (
    <WsPane
      flush
      title={`Editando «${extension.name}»`}
      meta={<code>{extension.key}</code>}
      actions={
        <>
          {dirty && (
            <button type="button" className="secondary small" onClick={() => saved && setFiles(saved)}>
              Descartar cambios
            </button>
          )}
          <button type="button" className="small" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? 'Guardando…' : dirty ? 'Guardar' : 'Guardado'}
          </button>
          <button type="button" className="secondary small" onClick={close}>
            Cerrar
          </button>
        </>
      }
    >
      {error && (
        <div className="ws-problems" role="alert">
          {error}
          <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setError(undefined)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
      {!saved ? (
        !error && <WsLoading />
      ) : (
        <div className="ws-ext-editor">
          <nav className="ws-explorer" aria-label="Archivos de la extensión">
            <div className="ws-explorer-head">
              <strong>Archivos</strong>
              <button type="button" className="ws-plain ws-icon-button" title="Nuevo archivo" aria-label="Nuevo archivo" onClick={addFile}>
                <Icon name="plus" size={16} />
              </button>
            </div>
            <div className="ws-explorer-body">
              <ul className="ws-list">
                {files.map((file) => (
                  <li key={file.path} className={file.path === selected ? 'ws-file active' : 'ws-file'}>
                    <button
                      type="button"
                      className="ws-plain ws-file-name"
                      aria-current={file.path === selected ? 'true' : undefined}
                      onClick={() => setSelected(file.path)}
                    >
                      {file.path}
                      {changed(file.path) && <span className="ws-dot" aria-label="sin guardar" />}
                    </button>
                  </li>
                ))}
              </ul>
              {current && current.path !== 'manifest.json' && (
                <div className="ws-actions">
                  <button type="button" className="secondary small" onClick={renameFile}>
                    Renombrar
                  </button>
                  <button type="button" className="secondary small" onClick={deleteFile}>
                    Quitar
                  </button>
                </div>
              )}
              <p className="ws-muted ws-folder-extra">Al guardar se comprueba el paquete entero. Ctrl+S también guarda. La guía está en docs/extensiones.md.</p>
            </div>
          </nav>
          <div className="ws-code">
            {current ? (
              <CodeFileEditor
                key={current.path}
                path={current.path}
                value={current.content}
                onChange={(content) => setFiles((list) => list.map((file) => (file.path === current.path ? { ...file, content } : file)))}
                onSave={() => void save()}
              />
            ) : (
              <p className="ws-muted">Elige un archivo.</p>
            )}
          </div>
        </div>
      )}
    </WsPane>
  );
}

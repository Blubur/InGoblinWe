'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  api,
  type ExtensionPackage,
  type ExtensionPackageCheck,
  type ExtensionSettingDefinition,
  type ExtensionSettingValue,
  type InstalledExtension,
} from '../lib/api';
import { formatDate } from '../lib/format';
import { lucideName } from '../lib/icons';
import { ExtensionEditor } from './ExtensionEditor';
import { Icon } from './Icon';
import { Menu, MenuItem, Workspace, WsCard, WsEmpty, WsItem, WsList, WsListGroup, WsLoading, WsPane, WsSplit, useWs } from './admin/Workspace';

interface Listing {
  extensions: InstalledExtension[];
  limits: { maxExtensions: number; maxFiles: number; maxFileChars: number; maxTotalChars: number };
  permissions: Record<string, string>;
}

/** Extensión de ejemplo para empezar: un saludo configurable en una zona. */
function examplePackage(): ExtensionPackage {
  const manifest = {
    id: 'saludo',
    nombre: 'Saludo',
    version: '1.0.0',
    descripcion: 'Ejemplo: una tarjeta con un saludo configurable donde pongas su zona.',
    autor: 'Goblins',
    icono: 'mensaje',
    permisos: ['pagina.zonas', 'pagina.estilos', 'pagina.acciones', 'usuario.basico', 'datos.miembros'],
    ajustes: [
      { clave: 'mensaje', etiqueta: 'Mensaje', tipo: 'texto', defecto: '¡Bienvenido al foro!' },
      { clave: 'mostrar_nombre', etiqueta: 'Saludar por el nombre', tipo: 'si_no', defecto: true },
      { clave: 'color', etiqueta: 'Color del borde', tipo: 'color', defecto: '#4f7f63' },
    ],
    zonas: [{ nombre: 'saludo', descripcion: 'La tarjeta del saludo' }],
    paginas: [{ nombre: 'saludos', titulo: 'Saludos', menu: true }],
  };
  const script = `// Corre aislado: solo puede usar lo que piden sus permisos (manifest.json).
function escapar(texto) {
  return String(texto).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; });
}

// Con el permiso datos.miembros, cada miembro guarda sus saludos (goblins.misDatos) y se
// pueden sumar los de todos (deTodos). Son promesas: la página hace la petición por la extensión.
var mios = 0;
var total = 0;

function pintar() {
  var ajustes = goblins.ajustes;
  var nombre = ajustes.mostrar_nombre && goblins.usuario ? ', ' + goblins.usuario.nombre : '';
  var datos = { mensaje: ajustes.mensaje, nombre: nombre, color: ajustes.color, mios: mios, total: total };
  // html/tarjeta.html con {clave} sustituido por cada dato (escapado).
  var html = goblins.html.tarjeta.replace(/\\{(\\w+)\\}/g, function (todo, clave) {
    return clave in datos ? escapar(datos[clave]) : todo;
  });
  goblins.zona('saludo', html);
}

// Página propia /x/saludo/saludos: su contenido es la zona «saludo-pagina-saludos».
function pintarPagina(lista) {
  var filas = lista
    .slice()
    .sort(function (a, b) { return (Number(b.valor) || 0) - (Number(a.valor) || 0); })
    .map(function (dato) {
      return '<li><strong>' + escapar(dato.usuario.nombre) + '</strong>: ' + escapar(Number(dato.valor) || 0) + '</li>';
    })
    .join('');
  goblins.zona('saludo-pagina-saludos', filas ? '<ol class="saludo-lista">' + filas + '</ol>' : '<p>Nadie ha saludado todavía.</p>');
}

function cargar() {
  return Promise.all([goblins.misDatos.leer('saludos'), goblins.misDatos.deTodos('saludos')]).then(function (r) {
    mios = Number(r[0]) || 0;
    total = r[1].reduce(function (suma, dato) { return suma + (Number(dato.valor) || 0); }, 0);
    pintar();
    pintarPagina(r[1]);
  });
}

// Los botones con data-goblins-accion="saludo:…" llegan aquí.
goblins.on('accion', function (accion) {
  if (accion.nombre !== 'saludo:hola') return;
  mios++;
  total++;
  pintar();
  goblins.misDatos.guardar('saludos', mios).then(cargar).catch(function (error) { console.error(error); });
});

pintar();
cargar().catch(function (error) { console.error(error); });
`;
  const card = `<div class="saludo-tarjeta" style="border-color: {color}">
  <p><strong>{mensaje}</strong>{nombre}</p>
  <button type="button" data-goblins-accion="saludo:hola">Saludar</button>
  <small>Tus saludos: {mios} · de todos: {total}</small>
</div>
`;
  const css = `.saludo-tarjeta {
  border: 2px solid;
  border-radius: 12px;
  padding: 12px 16px;
  margin: 12px 0;
  background: #ffffff;
}
.saludo-tarjeta small {
  margin-left: 8px;
  color: var(--ink-soft);
}
`;
  const readme = `# Saludo

Extensión de ejemplo. Para verla:

1. Actívala en Administración › Extensiones.
2. Pon su zona en una plantilla (por ejemplo, templates/portada.html):
   <div data-goblins-zona="saludo"></div>
3. Publica la personalización.

También tiene una página propia, /x/saludo/saludos (sale en el menú), con quién ha saludado más.

Archivos: manifest.json (nombre, permisos, ajustes, zonas y páginas), scripts/ (corren aislados),
styles/ (CSS, con el permiso pagina.estilos), html/ (trozos de HTML en goblins.html) y paginas/
(lo que se ve en cada página mientras carga).
`;
  return {
    format: 'goblins-extension',
    version: 1,
    files: [
      { path: 'manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: 'scripts/main.js', content: script },
      { path: 'html/tarjeta.html', content: card },
      { path: 'paginas/saludos.html', content: '<p class="muted">Cargando los saludos…</p>\n' },
      { path: 'styles/saludo.css', content: css },
      { path: 'README.md', content: readme },
    ],
  };
}

/** Extensión vacía para empezar a escribir una desde el panel. */
function blankPackage(key: string, name: string): ExtensionPackage {
  const manifest = {
    id: key,
    nombre: name,
    version: '0.1.0',
    descripcion: '',
    autor: '',
    permisos: ['pagina.zonas'],
    ajustes: [],
    zonas: [{ nombre: key, descripcion: 'Donde se pinta' }],
  };
  const script = `// Corre aislado: la API está en window.goblins (mira docs/extensiones.md).
// Pon <div data-goblins-zona="${key}"></div> en una plantilla y publica para ver esto.
goblins.zona('${key}', '<p>¡La extensión funciona!</p>');
`;
  return {
    format: 'goblins-extension',
    version: 1,
    files: [
      { path: 'manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: 'scripts/main.js', content: script },
    ],
  };
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function ExtensionIcon({ name }: { name?: string }) {
  return <Icon name={(name && lucideName(name)) || 'zap'} size={20} />;
}

function PermissionList({ permissions, catalog, highlight = [] }: { permissions: string[]; catalog: Record<string, string>; highlight?: string[] }) {
  if (permissions.length === 0) return <p className="muted">No pide permisos: sus scripts corren, pero no pueden tocar la página.</p>;
  return (
    <ul className="extension-permissions">
      {permissions.map((permission) => (
        <li key={permission} className={highlight.includes(permission) ? 'new' : undefined}>
          <code>{permission}</code> {catalog[permission] ?? ''}
          {highlight.includes(permission) && <span className="badge new">nuevo</span>}
        </li>
      ))}
    </ul>
  );
}

function SettingField({
  setting,
  value,
  onChange,
}: {
  setting: ExtensionSettingDefinition;
  value: ExtensionSettingValue | undefined;
  onChange: (value: ExtensionSettingValue) => void;
}) {
  const help = setting.ayuda ? <small className="muted">{setting.ayuda}</small> : null;
  switch (setting.tipo) {
    case 'si_no':
      return (
        <label className="inline-check">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          {setting.etiqueta}
          {help}
        </label>
      );
    case 'numero':
      return (
        <label>
          {setting.etiqueta}
          <input
            type="number"
            min={setting.min}
            max={setting.max}
            value={typeof value === 'number' ? value : ''}
            onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
          />
          {help}
        </label>
      );
    case 'opcion':
      return (
        <label>
          {setting.etiqueta}
          <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
            {(setting.opciones ?? []).map((option) => {
              const item = typeof option === 'string' ? { valor: option, etiqueta: option } : option;
              return (
                <option key={item.valor} value={item.valor}>
                  {item.etiqueta}
                </option>
              );
            })}
          </select>
          {help}
        </label>
      );
    case 'color':
      return (
        <label>
          {setting.etiqueta}
          <input type="color" value={typeof value === 'string' ? value : '#000000'} onChange={(e) => onChange(e.target.value)} />
          {help}
        </label>
      );
    case 'texto_largo':
      return (
        <label>
          {setting.etiqueta}
          <textarea rows={4} maxLength={5000} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
          {help}
        </label>
      );
    default:
      return (
        <label>
          {setting.etiqueta}
          <input maxLength={500} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
          {help}
        </label>
      );
  }
}

function ExtensionPane({
  extension,
  catalog,
  onChanged,
  onEdit,
}: {
  extension: InstalledExtension;
  catalog: Record<string, string>;
  onChanged: () => Promise<void>;
  onEdit: () => void;
}) {
  const { notify, fail } = useWs();
  const { manifest } = extension;
  const [draft, setDraft] = useState(extension.settings);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(extension.settings), [extension.settings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(extension.settings);
  const dataCount = extension.data.community + extension.data.members;

  async function patch(body: { enabled?: boolean; settings?: Record<string, ExtensionSettingValue> }) {
    setBusy(true);
    const result = await api(`/extensions/${extension.key}`, { method: 'PATCH', body });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    if (body.settings) notify('Ajustes guardados');
    if (body.enabled !== undefined) notify(body.enabled ? `«${extension.name}» activada` : `«${extension.name}» desactivada`);
    await onChanged();
  }

  async function exportIt() {
    const result = await api<ExtensionPackage>(`/extensions/${extension.key}/export`);
    if (!result.ok) return fail(result.message);
    download(`extension-${extension.key}-${extension.version}.json`, result.data);
  }

  async function clearData() {
    if (!window.confirm(`¿Borrar los ${dataCount} datos que ha guardado «${extension.name}»? No se puede deshacer.`)) return;
    const result = await api(`/extensions/${extension.key}/data/all`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify('Datos borrados');
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Desinstalar «${extension.name}»? Se pierden sus ajustes y los datos que haya guardado; sus zonas en las plantillas quedarán vacías.`)) return;
    const result = await api(`/extensions/${extension.key}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.message);
    notify(`«${extension.name}» desinstalada`);
    await onChanged();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void patch({ settings: draft });
  }

  return (
    <WsPane
      title={
        <span className="ws-ext-head">
          <ExtensionIcon name={manifest.icono} />
          {extension.name}
        </span>
      }
      meta={
        <>
          {extension.version} · <code>{extension.key}</code>
          {manifest.autor ? ` · de ${manifest.autor}` : ''}
        </>
      }
      actions={
        <>
          <label className="inline-check">
            <input type="checkbox" checked={extension.enabled} disabled={busy} onChange={(e) => void patch({ enabled: e.target.checked })} />
            {extension.enabled ? 'Activa' : 'Desactivada'}
          </label>
          <button type="button" className="secondary small" onClick={onEdit}>
            Editar archivos
          </button>
          <Menu label={<Icon name="chevron-down" size={14} />} title="Más acciones" className="secondary small">
            {(close) => (
              <>
                <MenuItem close={close} onSelect={() => void exportIt()}>
                  Exportar
                </MenuItem>
                {dataCount > 0 && (
                  <MenuItem close={close} onSelect={() => void clearData()}>
                    Borrar sus datos
                  </MenuItem>
                )}
                <hr />
                <MenuItem close={close} danger onSelect={() => void remove()}>
                  Desinstalar
                </MenuItem>
              </>
            )}
          </Menu>
        </>
      }
    >
      <div className="ws-page">
        {manifest.descripcion && <p>{manifest.descripcion}</p>}

        {manifest.ajustes.length > 0 && (
          <WsCard title={`Ajustes (${manifest.ajustes.length})`}>
            <form className="form" onSubmit={save}>
              {manifest.ajustes.map((setting) => (
                <SettingField
                  key={setting.clave}
                  setting={setting}
                  value={draft[setting.clave]}
                  onChange={(value) => setDraft((current) => ({ ...current, [setting.clave]: value }))}
                />
              ))}
              <div className="ws-actions">
                <button type="submit" disabled={busy || !dirty}>
                  Guardar ajustes
                </button>
                {dirty && (
                  <button type="button" className="secondary" onClick={() => setDraft(extension.settings)}>
                    Descartar
                  </button>
                )}
              </div>
            </form>
          </WsCard>
        )}

        <div className="ws-grid">
          <WsCard title={`Permisos (${manifest.permisos.length})`}>
            <PermissionList permissions={manifest.permisos} catalog={catalog} />
          </WsCard>

          {manifest.zonas.length > 0 && (
            <WsCard title={`Dónde aparece (${manifest.zonas.length})`} hint="Pon estas zonas en tus plantillas (Personalización) y publica.">
              <ul className="extension-zones">
                {manifest.zonas.map((zone) => {
                  const snippet = `<div data-goblins-zona="${zone.nombre}"></div>`;
                  return (
                    <li key={zone.nombre}>
                      <code>{snippet}</code>
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => void navigator.clipboard?.writeText(snippet).then(() => notify('Copiado'))}
                      >
                        Copiar
                      </button>
                      {zone.descripcion && <span className="muted"> {zone.descripcion}</span>}
                    </li>
                  );
                })}
              </ul>
            </WsCard>
          )}

          {(manifest.paginas ?? []).length > 0 && (
            <WsCard title={`Páginas (${manifest.paginas.length})`} hint="Su aspecto se cambia en Personalización › templates/pagina_extension.html.">
              <ul className="extension-zones">
                {manifest.paginas.map((page) => (
                  <li key={page.nombre}>
                    {extension.enabled ? <a href={`/x/${extension.key}/${page.nombre}`}>{page.titulo}</a> : page.titulo}{' '}
                    <code>/x/{extension.key}/{page.nombre}</code>
                    {page.menu && <span className="muted"> · en el menú</span>}
                  </li>
                ))}
              </ul>
            </WsCard>
          )}

          {(manifest.permisos.some((permission) => permission.startsWith('datos.')) || dataCount > 0) && (
            <WsCard title="Datos guardados">
              <p className="muted extension-data">
                {extension.data.community} de la comunidad · {extension.data.members} de miembros
                {extension.data.chars > 0 && ` (${extension.data.chars.toLocaleString('es-ES')} caracteres)`}
              </p>
            </WsCard>
          )}

          <WsCard title={`Archivos (${extension.files.length})`}>
            <ul className="extension-files">
              {extension.files.map((file) => (
                <li key={file.path}>
                  <code>{file.path}</code> <span className="muted">{file.size.toLocaleString('es-ES')} caracteres</span>
                </li>
              ))}
            </ul>
          </WsCard>
        </div>

        <p className="ws-muted">
          Instalada {formatDate(extension.installedAt)}
          {extension.installedByName ? ` por ${extension.installedByName}` : ''}
          {extension.updatedAt !== extension.installedAt &&
            ` · cambiada ${formatDate(extension.updatedAt)}${extension.updatedByName ? ` por ${extension.updatedByName}` : ''}`}
        </p>
      </div>
    </WsPane>
  );
}

/** Revisar un paquete antes de instalarlo o actualizarlo: qué es y qué podrá hacer. */
function ReviewPane({
  check,
  fileName,
  catalog,
  busy,
  onInstall,
  onCancel,
}: {
  check: ExtensionPackageCheck;
  fileName: string;
  catalog: Record<string, string>;
  busy: boolean;
  onInstall: () => void;
  onCancel: () => void;
}) {
  return (
    <WsPane
      title={`${check.installed ? 'Actualizar' : 'Instalar'} «${check.manifest.nombre}» ${check.manifest.version}`}
      meta={
        <>
          <code>{check.manifest.id}</code>
          {check.manifest.autor ? ` · de ${check.manifest.autor}` : ''} · {fileName}
        </>
      }
      actions={
        <>
          <button type="button" className="secondary small" onClick={onCancel}>
            Cancelar
          </button>
          <button type="button" className="small" disabled={busy} onClick={onInstall}>
            {busy ? 'Instalando…' : check.installed ? 'Actualizar' : 'Instalar'}
          </button>
        </>
      }
    >
      <div className="ws-page">
        <WsCard className="extension-review">
          <div className="ws-ext-head">
            <ExtensionIcon name={check.manifest.icono} />
            <strong>Revisa lo que pide antes de instalarla</strong>
          </div>
          {check.manifest.descripcion && <p>{check.manifest.descripcion}</p>}
          {check.installed && (
            <p className={check.versionChange === -1 ? 'error' : 'muted'}>
              Ya tienes la versión {check.installed.version}
              {check.versionChange === -1 ? ': esta es más antigua.' : check.versionChange === 0 ? ': es la misma versión.' : '.'} Se conservan sus
              ajustes.
              {check.installed.enabled && check.newPermissions.length > 0 && ' Como pide permisos nuevos, quedará desactivada hasta que la vuelvas a activar.'}
            </p>
          )}
        </WsCard>
        <WsCard title="Podrá">
          <PermissionList permissions={check.manifest.permisos} catalog={catalog} highlight={check.installed ? check.newPermissions : []} />
        </WsCard>
        <WsCard title={`Archivos (${check.files.length})`}>
          <p className="muted">{check.files.map((file) => file.path).join(', ')}</p>
        </WsCard>
      </div>
    </WsPane>
  );
}

/**
 * Administración › Extensiones: instalar paquetes (revisando antes qué piden), activarlas,
 * configurarlas, actualizarlas, exportarlas y desinstalarlas. Sus scripts corren aislados y solo
 * con los permisos de su manifiesto. A la izquierda las instaladas; a la derecha la elegida, la
 * revisión de un paquete o el editor de archivos.
 */
export function ExtensionsAdmin() {
  const { notify, fail } = useWs();
  const [listing, setListing] = useState<Listing | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState<{ pkg: unknown; check: ExtensionPackageCheck; fileName: string } | undefined>();
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<string | undefined>();
  const [editing, setEditing] = useState<string | undefined>();

  async function load() {
    const result = await api<Listing>('/extensions');
    if (!result.ok) return setError(result.message);
    setListing(result.data);
  }

  useEffect(() => {
    void load();
  }, []);

  async function review(pkg: unknown, fileName: string) {
    const result = await api<{ check: ExtensionPackageCheck }>('/extensions/check', { method: 'POST', body: pkg });
    if (!result.ok) return fail(result.message);
    setEditing(undefined);
    setPending({ pkg, check: result.data.check, fileName });
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let pkg: unknown;
    try {
      pkg = JSON.parse(await file.text());
    } catch {
      return fail(`${file.name} no es un JSON válido`);
    }
    await review(pkg, file.name);
  }

  async function install() {
    if (!pending) return;
    setBusy(true);
    const update = pending.check.installed !== null;
    const result = await api<{ extension: InstalledExtension; updated: boolean; disabledForReview: string[] }>(
      `/extensions${update ? '?actualizar=1' : ''}`,
      { method: 'POST', body: pending.pkg },
    );
    setBusy(false);
    if (!result.ok) return fail(result.message);
    const { extension, updated, disabledForReview } = result.data;
    setPending(undefined);
    setSelected(extension.key);
    notify(
      updated
        ? disabledForReview.length > 0
          ? `«${extension.name}» actualizada a ${extension.version}. Pide permisos nuevos (${disabledForReview.join(', ')}), así que se ha desactivado: revísala y vuelve a activarla.`
          : `«${extension.name}» actualizada a ${extension.version}; se conservan sus ajustes.`
        : `«${extension.name}» instalada. Está desactivada: actívala cuando quieras.`,
    );
    await load();
  }

  /** Nueva extensión vacía: se instala (desactivada) y se abre en el editor. */
  async function createBlank() {
    const name = window.prompt('Nombre de la extensión nueva', 'Mi extensión')?.trim();
    if (!name) return;
    const suggested =
      name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^[^a-z]+|_+$/g, '')
        .slice(0, 40) || 'mi_extension';
    const key = window.prompt('Identificador (minúsculas, números y _; no se puede cambiar después)', suggested)?.trim();
    if (!key) return;
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) return fail('Identificador no válido: minúsculas, números y _, de 2 a 40, empezando por letra');
    const result = await api<{ extension: InstalledExtension }>('/extensions', { method: 'POST', body: blankPackage(key, name.slice(0, 80)) });
    if (!result.ok) return fail(result.message);
    await load();
    setPending(undefined);
    setSelected(key);
    setEditing(key);
  }

  const catalog = listing?.permissions ?? {};
  const extensions = listing?.extensions ?? [];
  const current = extensions.find((extension) => extension.key === selected) ?? extensions[0];
  const editingExtension = extensions.find((extension) => extension.key === editing);

  const help = (
    <>
      <p>
        Paquetes que añaden funciones al foro. Sus scripts corren aislados (no ven tu sesión ni los mensajes) y solo pueden hacer lo que
        piden sus permisos; aun así, instala solo extensiones de quien te fíes.
      </p>
      <p>Antes de instalar o actualizar se enseña qué pide. Si una actualización pide permisos nuevos, se desactiva hasta que la revises.</p>
      <p>Las zonas se ponen en las plantillas de Personalización; la guía para escribir extensiones está en docs/extensiones.md.</p>
    </>
  );

  return (
    <Workspace
      title="Extensiones"
      help={help}
      extra={listing && <span className="ws-chip">{extensions.length} de {listing.limits.maxExtensions}</span>}
      actions={
        <>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => void chooseFile(e)} />
          <button type="button" className="small" onClick={() => fileInput.current?.click()}>
            Instalar desde archivo…
          </button>
          <Menu label={<>Más <Icon name="chevron-down" size={14} /></>} className="secondary small" title="Crear o probar una extensión">
            {(close) => (
              <>
                <MenuItem close={close} onSelect={() => void createBlank()}>
                  Nueva extensión vacía
                </MenuItem>
                <hr />
                <MenuItem close={close} onSelect={() => void review(examplePackage(), 'ejemplo')}>
                  Instalar el ejemplo
                </MenuItem>
                <MenuItem close={close} onSelect={() => download('extension-saludo-1.0.0.json', examplePackage())}>
                  Descargar el ejemplo
                </MenuItem>
              </>
            )}
          </Menu>
        </>
      }
    >
      {!listing ? (
        <WsLoading error={error} />
      ) : (
        <WsSplit
          list={
            <WsList title="Instaladas" count={extensions.length}>
              <WsListGroup empty="Todavía no hay extensiones.">
                {extensions.map((extension) => (
                  <WsItem
                    key={extension.key}
                    active={!pending && current?.key === extension.key}
                    onSelect={() => {
                      if (editingExtension && editing !== extension.key && !window.confirm('¿Dejar el editor? Lo que no hayas guardado se pierde.')) return;
                      setPending(undefined);
                      setEditing(undefined);
                      setSelected(extension.key);
                    }}
                    lead={<ExtensionIcon name={extension.manifest.icono} />}
                    label={extension.name}
                    meta={`${extension.version} · ${extension.enabled ? 'activa' : 'desactivada'}`}
                    trail={extension.enabled ? <span className="ws-status-dot live-dot" aria-label="activa" /> : undefined}
                  />
                ))}
              </WsListGroup>
            </WsList>
          }
        >
          {pending ? (
            <ReviewPane
              check={pending.check}
              fileName={pending.fileName}
              catalog={catalog}
              busy={busy}
              onInstall={() => void install()}
              onCancel={() => setPending(undefined)}
            />
          ) : editingExtension ? (
            <ExtensionEditor
              key={editingExtension.key}
              extension={editingExtension}
              onClose={() => setEditing(undefined)}
              onSaved={async (message) => {
                notify(message);
                await load();
              }}
            />
          ) : current ? (
            <ExtensionPane
              key={current.key}
              extension={current}
              catalog={catalog}
              onChanged={async () => {
                await load();
              }}
              onEdit={() => setEditing(current.key)}
            />
          ) : (
            <WsPane>
              <WsEmpty title="Todavía no hay extensiones">
                <p>Instala una desde un archivo .json o prueba con la de ejemplo (menú «Más») para ver cómo funcionan.</p>
              </WsEmpty>
            </WsPane>
          )}
        </WsSplit>
      )}
    </Workspace>
  );
}

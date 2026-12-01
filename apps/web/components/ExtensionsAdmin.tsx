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
  background: var(--card);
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

function ExtensionCard({
  extension,
  catalog,
  onChanged,
  onError,
  onEdit,
}: {
  extension: InstalledExtension;
  catalog: Record<string, string>;
  onChanged: () => Promise<void>;
  onError: (message: string | undefined) => void;
  onEdit: () => void;
}) {
  const { manifest } = extension;
  const [draft, setDraft] = useState(extension.settings);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(extension.settings), [extension.settings]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(extension.settings);

  async function patch(body: { enabled?: boolean; settings?: Record<string, ExtensionSettingValue> }) {
    setBusy(true);
    onError(undefined);
    const result = await api(`/extensions/${extension.key}`, { method: 'PATCH', body });
    setBusy(false);
    if (!result.ok) return onError(result.message);
    if (body.settings) setSaved(true);
    await onChanged();
  }

  async function exportIt() {
    const result = await api<ExtensionPackage>(`/extensions/${extension.key}/export`);
    if (!result.ok) return onError(result.message);
    download(`extension-${extension.key}-${extension.version}.json`, result.data);
  }

  async function clearData() {
    const total = extension.data.community + extension.data.members;
    if (!window.confirm(`¿Borrar los ${total} datos que ha guardado «${extension.name}»? No se puede deshacer.`)) return;
    const result = await api(`/extensions/${extension.key}/data/all`, { method: 'DELETE' });
    if (!result.ok) return onError(result.message);
    await onChanged();
  }

  async function remove() {
    if (!window.confirm(`¿Desinstalar «${extension.name}»? Se pierden sus ajustes y los datos que haya guardado; sus zonas en las plantillas quedarán vacías.`)) return;
    const result = await api(`/extensions/${extension.key}`, { method: 'DELETE' });
    if (!result.ok) return onError(result.message);
    await onChanged();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void patch({ settings: draft });
  }

  return (
    <article className={`card extension-card${extension.enabled ? ' enabled' : ''}`}>
      <header className="extension-head">
        <ExtensionIcon name={manifest.icono} />
        <div>
          <h3>
            {extension.name} <span className="muted">{extension.version}</span>
          </h3>
          <p className="muted">
            <code>{extension.key}</code>
            {manifest.autor ? ` · de ${manifest.autor}` : ''}
          </p>
        </div>
        <label className="inline-check extension-toggle">
          <input type="checkbox" checked={extension.enabled} disabled={busy} onChange={(e) => void patch({ enabled: e.target.checked })} />
          {extension.enabled ? 'Activa' : 'Desactivada'}
        </label>
      </header>
      {manifest.descripcion && <p>{manifest.descripcion}</p>}

      <details>
        <summary>Permisos ({manifest.permisos.length})</summary>
        <PermissionList permissions={manifest.permisos} catalog={catalog} />
      </details>

      {manifest.zonas.length > 0 && (
        <details open={!extension.enabled ? undefined : true}>
          <summary>Dónde aparece ({manifest.zonas.length})</summary>
          <p className="muted">Pon estas zonas en tus plantillas (Personalización) y publica:</p>
          <ul className="extension-zones">
            {manifest.zonas.map((zone) => {
              const snippet = `<div data-goblins-zona="${zone.nombre}"></div>`;
              return (
                <li key={zone.nombre}>
                  <code>{snippet}</code>
                  <button type="button" className="secondary small" onClick={() => void navigator.clipboard?.writeText(snippet)}>
                    Copiar
                  </button>
                  {zone.descripcion && <span className="muted"> {zone.descripcion}</span>}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {(manifest.paginas ?? []).length > 0 && (
        <details>
          <summary>Páginas ({manifest.paginas.length})</summary>
          <ul className="extension-zones">
            {manifest.paginas.map((page) => (
              <li key={page.nombre}>
                {extension.enabled ? <a href={`/x/${extension.key}/${page.nombre}`}>{page.titulo}</a> : page.titulo}{' '}
                <code>/x/{extension.key}/{page.nombre}</code>
                {page.menu && <span className="muted"> · en el menú</span>}
              </li>
            ))}
          </ul>
          <p className="muted">Su aspecto se cambia en Personalización › templates/pagina_extension.html.</p>
        </details>
      )}

      {manifest.ajustes.length > 0 && (
        <details>
          <summary>Ajustes ({manifest.ajustes.length})</summary>
          <form className="form" onSubmit={save}>
            {manifest.ajustes.map((setting) => (
              <SettingField
                key={setting.clave}
                setting={setting}
                value={draft[setting.clave]}
                onChange={(value) => {
                  setSaved(false);
                  setDraft((current) => ({ ...current, [setting.clave]: value }));
                }}
              />
            ))}
            <p>
              <button type="submit" disabled={busy || !dirty}>
                Guardar ajustes
              </button>{' '}
              {dirty && (
                <button type="button" className="secondary" onClick={() => setDraft(extension.settings)}>
                  Descartar
                </button>
              )}
              {saved && !dirty && <span className="muted"> Guardados.</span>}
            </p>
          </form>
        </details>
      )}

      {(manifest.permisos.some((permission) => permission.startsWith('datos.')) || extension.data.community + extension.data.members > 0) && (
        <p className="muted extension-data">
          Datos guardados: {extension.data.community} de la comunidad · {extension.data.members} de miembros
          {extension.data.chars > 0 && ` (${extension.data.chars.toLocaleString('es-ES')} caracteres)`}
          {extension.data.community + extension.data.members > 0 && (
            <>
              {' '}
              <button type="button" className="secondary small" onClick={() => void clearData()}>
                Borrar los datos
              </button>
            </>
          )}
        </p>
      )}

      <details>
        <summary>Archivos ({extension.files.length})</summary>
        <ul className="extension-files">
          {extension.files.map((file) => (
            <li key={file.path}>
              <code>{file.path}</code> <span className="muted">{file.size.toLocaleString('es-ES')} caracteres</span>
            </li>
          ))}
        </ul>
      </details>

      <footer className="extension-foot">
        <span className="muted">
          Instalada {formatDate(extension.installedAt)}
          {extension.installedByName ? ` por ${extension.installedByName}` : ''}
          {extension.updatedAt !== extension.installedAt &&
            ` · cambiada ${formatDate(extension.updatedAt)}${extension.updatedByName ? ` por ${extension.updatedByName}` : ''}`}
        </span>
        <span>
          <button type="button" className="secondary small" onClick={onEdit}>
            Editar archivos
          </button>{' '}
          <button type="button" className="secondary small" onClick={() => void exportIt()}>
            Exportar
          </button>{' '}
          <button type="button" className="secondary small" onClick={() => void remove()}>
            Desinstalar
          </button>
        </span>
      </footer>
    </article>
  );
}

/**
 * Administración › Extensiones: instalar paquetes (revisando antes qué piden), activarlas,
 * configurarlas, actualizarlas, exportarlas y desinstalarlas. Sus scripts corren aislados y solo
 * con los permisos de su manifiesto.
 */
export function ExtensionsAdmin() {
  const [listing, setListing] = useState<Listing | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [pending, setPending] = useState<{ pkg: unknown; check: ExtensionPackageCheck; fileName: string } | undefined>();
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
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
    setError(undefined);
    setNotice(undefined);
    const result = await api<{ check: ExtensionPackageCheck }>('/extensions/check', { method: 'POST', body: pkg });
    if (!result.ok) return setError(result.message);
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
      return setError(`${file.name} no es un JSON válido`);
    }
    await review(pkg, file.name);
  }

  async function install() {
    if (!pending) return;
    setBusy(true);
    setError(undefined);
    const update = pending.check.installed !== null;
    const result = await api<{ extension: InstalledExtension; updated: boolean; disabledForReview: string[] }>(
      `/extensions${update ? '?actualizar=1' : ''}`,
      { method: 'POST', body: pending.pkg },
    );
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const { extension, updated, disabledForReview } = result.data;
    setPending(undefined);
    setNotice(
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
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) return setError('Identificador no válido: minúsculas, números y _, de 2 a 40, empezando por letra');
    setError(undefined);
    setNotice(undefined);
    const result = await api<{ extension: InstalledExtension }>('/extensions', { method: 'POST', body: blankPackage(key, name.slice(0, 80)) });
    if (!result.ok) return setError(result.message);
    await load();
    setEditing(key);
  }

  const catalog = listing?.permissions ?? {};
  const editingExtension = listing?.extensions.find((extension) => extension.key === editing);
  const check = pending?.check;

  return (
    <>
      <h2 className="page-title">Extensiones</h2>
      <p className="muted">
        Paquetes que añaden funciones al foro. Sus scripts corren aislados (no ven tu sesión ni los mensajes) y solo pueden hacer lo
        que piden sus permisos; aun así, instala solo extensiones de quien te fíes.
      </p>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      <div className="row-actions extension-toolbar">
        <button type="button" onClick={() => fileInput.current?.click()}>
          Instalar desde archivo…
        </button>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => void chooseFile(e)} />
        <button type="button" className="secondary" onClick={() => void createBlank()}>
          Nueva extensión
        </button>
        <button type="button" className="secondary" onClick={() => download('extension-saludo-1.0.0.json', examplePackage())}>
          Descargar una extensión de ejemplo
        </button>
        <button type="button" className="secondary" onClick={() => void review(examplePackage(), 'ejemplo')}>
          Instalar el ejemplo
        </button>
        {listing && (
          <span className="muted">
            {listing.extensions.length} de {listing.limits.maxExtensions}
          </span>
        )}
      </div>

      {check && (
        <section className="card extension-review" aria-label="Revisar la extensión antes de instalarla">
          <header className="extension-head">
            <ExtensionIcon name={check.manifest.icono} />
            <div>
              <h3>
                {check.installed ? 'Actualizar' : 'Instalar'} «{check.manifest.nombre}» {check.manifest.version}
              </h3>
              <p className="muted">
                <code>{check.manifest.id}</code>
                {check.manifest.autor ? ` · de ${check.manifest.autor}` : ''} · {pending?.fileName}
              </p>
            </div>
          </header>
          {check.manifest.descripcion && <p>{check.manifest.descripcion}</p>}
          {check.installed && (
            <p className={check.versionChange === -1 ? 'error' : 'muted'}>
              Ya tienes la versión {check.installed.version}
              {check.versionChange === -1 ? ': esta es más antigua.' : check.versionChange === 0 ? ': es la misma versión.' : '.'} Se
              conservan sus ajustes.
              {check.installed.enabled && check.newPermissions.length > 0 && ' Como pide permisos nuevos, quedará desactivada hasta que la vuelvas a activar.'}
            </p>
          )}
          <h4>Podrá:</h4>
          <PermissionList permissions={check.manifest.permisos} catalog={catalog} highlight={check.installed ? check.newPermissions : []} />
          <p className="muted">
            {check.files.length} archivos: {check.files.map((file) => file.path).join(', ')}
          </p>
          <p>
            <button type="button" disabled={busy} onClick={() => void install()}>
              {busy ? 'Instalando…' : check.installed ? 'Actualizar' : 'Instalar'}
            </button>{' '}
            <button type="button" className="secondary" onClick={() => setPending(undefined)}>
              Cancelar
            </button>
          </p>
        </section>
      )}

      {editingExtension && (
        <ExtensionEditor
          key={editingExtension.key}
          extension={editingExtension}
          onClose={() => setEditing(undefined)}
          onSaved={async (message) => {
            setNotice(message);
            await load();
          }}
        />
      )}

      {!listing && !error && <p className="notice">Cargando…</p>}
      {listing?.extensions.length === 0 && !check && (
        <p className="notice">Todavía no hay extensiones. Prueba con la de ejemplo para ver cómo funcionan.</p>
      )}
      {listing?.extensions.map((extension) => (
        <ExtensionCard
          key={extension.key}
          extension={extension}
          catalog={catalog}
          onChanged={load}
          onError={setError}
          onEdit={() => {
            setEditing(extension.key);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      ))}
    </>
  );
}

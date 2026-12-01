'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  api,
  type CompileProblem,
  type CustomizationPublication,
  type SiteCustomization,
  type CustomizationFile,
  type CustomizationFileSummary,
  type CustomizationEnvironment,
  type CustomizationListing,
  type CustomizationVersion,
} from '../lib/api';
import { formatDate } from '../lib/format';

const CodeFileEditor = dynamic(() => import('./customization/CodeFileEditor'), {
  ssr: false,
  loading: () => <p className="notice">Cargando el editor…</p>,
});
import { VariablesPanel } from './customization/VariablesPanel';
import { AppearanceEditor } from './customization/AppearanceEditor';
import { useAdminTools } from './CommunityShell';

const VersionDiff = dynamic(() => import('./customization/VersionDiff'), {
  ssr: false,
  loading: () => <p className="notice">Cargando la comparación…</p>,
});

/** Pestañas del explorador: cada una enseña los archivos de una carpeta. */
const EXPLORER_TABS = [
  { folder: 'templates', label: 'Plantillas', hint: 'Plantillas HTML (templates/)' },
  { folder: 'styles', label: 'Estilos', hint: 'CSS y SCSS (styles/)' },
  { folder: 'scripts', label: 'JS', hint: 'JavaScript (scripts/)' },
  { folder: 'pages', label: 'Páginas', hint: 'Páginas propias en /p/… (pages/)' },
  { folder: 'config', label: 'Ajustes', hint: 'Configuración en JSON (config/)' },
  { folder: 'icons', label: 'Iconos', hint: 'Iconos SVG propios (icons/): {{ "nombre" | icono }}' },
] as const;
type ExplorerFolder = (typeof EXPLORER_TABS)[number]['folder'];

/** Grupos de la pestaña Plantillas: archivo de templates/ → nombre legible. */
const TEMPLATE_GROUPS: { title: string; files: Record<string, string> }[] = [
  {
    title: 'Páginas del foro',
    files: {
      portada: 'Portada',
      foro: 'Foro',
      tema: 'Tema',
      mensaje: 'Cada mensaje',
      perfil: 'Perfil',
      avisos: 'Avisos',
      privados: 'Mensajes privados',
      conversacion: 'Conversación',
      nueva_conversacion: 'Nueva conversación',
      temas_usuario: 'Temas de una persona',
      mensajes_usuario: 'Mensajes de una persona',
      miembros: 'Miembros',
      pagina_extension: 'Páginas de extensiones',
      tienda: 'Tienda',
      inventario: 'Inventario',
      clasificacion: 'Clasificación',
    },
  },
  {
    title: 'Marco',
    files: { barra_lateral: 'Barra lateral', header: 'Cabecera', footer: 'Pie', home: 'Extra de la portada', sidebar: 'Extra de la barra' },
  },
  { title: 'Entrar', files: { login: 'Entrar', registro: 'Crear cuenta' } },
];

/** Scripts: aislados (lo normal) y de confianza (scripts/confianza/, tocan la página). */
function groupScripts(files: CustomizationFileSummary[]): { title: string; items: { file: CustomizationFileSummary; label: string }[] }[] {
  const trusted = files.filter((file) => file.path.startsWith('scripts/confianza/'));
  const isolated = files.filter((file) => !file.path.startsWith('scripts/confianza/'));
  return [
    { title: 'Aislados', items: isolated.map((file) => ({ file, label: file.path.slice('scripts/'.length) })) },
    { title: 'De confianza (tocan la página)', items: trusted.map((file) => ({ file, label: file.path.slice('scripts/confianza/'.length) })) },
  ].filter((group) => group.items.length > 0);
}

/** Agrupa los archivos de templates/: páginas, marco, entrar, piezas (componentes y layouts) y otros. */
function groupTemplates(files: CustomizationFileSummary[]): { title: string; items: { file: CustomizationFileSummary; label: string }[] }[] {
  const used = new Set<string>();
  const groups = TEMPLATE_GROUPS.map((group) => ({
    title: group.title,
    items: Object.entries(group.files).flatMap(([name, label]) => {
      const file = files.find((f) => f.path === `templates/${name}.html`);
      if (!file) return [];
      used.add(file.id);
      return [{ file, label }];
    }),
  }));
  const parts = files
    .filter((f) => /^templates\/(componentes|layouts)\//.test(f.path))
    .map((file) => {
      used.add(file.id);
      const [, kind, name] = /^templates\/(componentes|layouts)\/(.+?)(\.html)?$/.exec(file.path)!;
      return { file, label: `${name} · ${kind === 'componentes' ? 'componente' : 'layout'}` };
    });
  groups.push({ title: 'Piezas', items: parts });
  groups.push({ title: 'Otras', items: files.filter((f) => !used.has(f.id)).map((file) => ({ file, label: file.path.slice('templates/'.length) })) });
  return groups.filter((group) => group.items.length > 0);
}

const AUTOSAVE_KEY = 'goblins-personalizacion:autoguardado';
/** Entorno abierto en el panel (cada comunidad tiene su propio origen, así que no se mezclan). */
const ENVIRONMENT_KEY = 'goblins-personalizacion:entorno';

function storedEnvironment(): string | null {
  try {
    return window.localStorage.getItem(ENVIRONMENT_KEY);
  } catch {
    return null;
  }
}

function storeEnvironment(id: string | null) {
  try {
    if (id) window.localStorage.setItem(ENVIRONMENT_KEY, id);
    else window.localStorage.removeItem(ENVIRONMENT_KEY);
  } catch {
    // Sin almacenamiento: se vuelve al principal en cada visita.
  }
}

/** Un archivo abierto en una pestaña: lo guardado y lo que hay en el editor. */
interface OpenFile {
  file: CustomizationFile;
  draft: string;
}

const isDirty = (open: OpenFile) => open.draft !== open.file.content;
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Panel de personalización: explorador de archivos por carpeta, pestañas, editor CodeMirror,
 * guardado (botón, Ctrl+S o automático), historial con comparación y restauración, e importar y
 * exportar todos los archivos. Lo que se guarda aquí aún no cambia el foro: eso llega al publicar.
 */
export function CustomizationPanel() {
  const [listing, setListing] = useState<CustomizationListing | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [tabs, setTabs] = useState<OpenFile[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [autosave, setAutosave] = useState(false);
  const [showVariables, setShowVariables] = useState(false);
  /** config/theme.json se abre en el editor visual (se puede pasar a código). */
  const [themeVisual, setThemeVisual] = useState(true);
  /** En pantallas estrechas el explorador se pliega; se abre solo mientras no hay archivo abierto. */
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [explorerTab, setExplorerTab] = useState<ExplorerFolder>('templates');
  const [insert, setInsert] = useState<{ text: string; id: number } | undefined>();
  const importInput = useRef<HTMLInputElement>(null);

  const active = tabs.find((tab) => tab.file.id === activeId);

  // Al abrir un archivo (desde una pestaña, un error o al crearlo), el explorador va a su carpeta.
  const activeFolder = active?.file.path.split('/')[0];
  useEffect(() => {
    const tab = EXPLORER_TABS.find((candidate) => candidate.folder === activeFolder);
    if (tab) setExplorerTab(tab.folder);
  }, [activeFolder]);

  const [environments, setEnvironments] = useState<CustomizationEnvironment[]>([]);
  const loadEnvironments = useCallback(async () => {
    const result = await api<{ environments: CustomizationEnvironment[] }>('/customization/environments');
    if (result.ok) setEnvironments(result.data.environments);
  }, []);

  /** Carga los archivos del entorno guardado (si ya no existe, los del principal). */
  const reload = useCallback(async () => {
    const stored = storedEnvironment();
    let result = await api<CustomizationListing>(`/customization/files${stored ? `?entorno=${stored}` : ''}`);
    if (!result.ok && stored && result.status === 404) {
      storeEnvironment(null);
      result = await api<CustomizationListing>('/customization/files');
    }
    if (!result.ok) return setError(result.message);
    setListing(result.data);
  }, []);

  useEffect(() => {
    void reload();
    void loadEnvironments();
    try {
      setAutosave(window.localStorage.getItem(AUTOSAVE_KEY) === '1');
    } catch {
      // Sin almacenamiento: el autoguardado empieza apagado.
    }
  }, [reload, loadEnvironments]);

  /** ?entorno=<id> del entorno abierto, para las llamadas que dependen de él. */
  const envQuery = listing ? `?entorno=${listing.environment.id}` : '';

  /** Cambia de entorno: cierra las pestañas (avisando si hay cambios sin guardar) y carga sus archivos. */
  async function switchEnvironment(id: string) {
    if (tabs.some(isDirty) && !window.confirm('Hay archivos con cambios sin guardar; se perderán al cambiar de tema. ¿Seguir?')) return;
    storeEnvironment(id);
    setTabs([]);
    setActiveId(undefined);
    await reload();
  }

  async function createEnvironment() {
    if (!listing) return;
    const name = window.prompt(`Nombre del tema nuevo (será una copia de «${listing.environment.name}»), por ejemplo «Navidad» u «Oscuro»:`);
    if (!name?.trim()) return;
    const result = await api<{ environment: CustomizationEnvironment }>('/customization/environments', {
      method: 'POST',
      body: { name: name.trim(), copyFrom: listing.environment.id },
    });
    if (!result.ok) return setError(result.message);
    await loadEnvironments();
    await switchEnvironment(result.data.environment.id);
    flash(`Tema «${result.data.environment.name}» creado: lo que cambies aquí no toca a los demás.`);
  }

  async function renameEnvironment() {
    if (!listing) return;
    const name = window.prompt('Nuevo nombre del tema:', listing.environment.name);
    if (!name?.trim() || name.trim() === listing.environment.name) return;
    const result = await api(`/customization/environments/${listing.environment.id}`, { method: 'PATCH', body: { name: name.trim() } });
    if (!result.ok) return setError(result.message);
    await loadEnvironments();
    await reload();
  }

  async function deleteEnvironment() {
    if (!listing || listing.environment.isMain) return;
    if (!window.confirm(`¿Borrar el tema «${listing.environment.name}» con todos sus archivos e historial? Lo que ya esté publicado no cambia. No se puede deshacer.`)) return;
    const result = await api(`/customization/environments/${listing.environment.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    storeEnvironment(null);
    setTabs([]);
    setActiveId(undefined);
    await loadEnvironments();
    await reload();
  }

  // Avisar antes de salir de la página con cambios sin guardar.
  useEffect(() => {
    const dirty = tabs.some(isDirty);
    if (!dirty) return;
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [tabs]);

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice((current) => (current === message ? undefined : current)), 4000);
  }

  function replaceFile(file: CustomizationFile, keepDraft = false) {
    setTabs((current) =>
      current.map((tab) => (tab.file.id === file.id ? { file, draft: keepDraft ? tab.draft : file.content } : tab)),
    );
  }

  async function openFile(summary: CustomizationFileSummary) {
    setActiveId(summary.id);
    setShowHistory(false);
    setExplorerOpen(false);
    const folder = EXPLORER_TABS.find((tab) => summary.path.startsWith(`${tab.folder}/`))?.folder;
    if (folder) setExplorerTab(folder);
    if (tabs.some((tab) => tab.file.id === summary.id)) return;
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${summary.id}`);
    if (!result.ok) return setError(result.message);
    setTabs((current) =>
      current.some((tab) => tab.file.id === summary.id) ? current : [...current, { file: result.data.file, draft: result.data.file.content }],
    );
  }

  function closeTab(id: string) {
    const tab = tabs.find((t) => t.file.id === id);
    if (tab && isDirty(tab) && !window.confirm(`«${fileName(tab.file.path)}» tiene cambios sin guardar. ¿Cerrar igualmente?`)) return;
    const rest = tabs.filter((t) => t.file.id !== id);
    setTabs(rest);
    if (activeId === id) setActiveId(rest.at(-1)?.file.id);
  }

  const save = useCallback(
    async (target?: OpenFile) => {
      const tab = target ?? active;
      if (!tab || !isDirty(tab) || saving) return;
      setSaving(true);
      setError(undefined);
      const result = await api<{ file: CustomizationFile }>(`/customization/files/${tab.file.id}`, {
        method: 'PUT',
        body: { content: tab.draft, baseVersion: tab.file.version },
      });
      setSaving(false);
      if (!result.ok) {
        if (result.status === 409) {
          setError(`${result.message} Tus cambios siguen en el editor: cópialos antes de recargar el archivo.`);
        } else setError(result.message);
        return;
      }
      // Si se siguió escribiendo mientras se guardaba, se conserva lo nuevo como cambios pendientes.
      setTabs((current) =>
        current.map((t) => (t.file.id === tab.file.id ? { file: result.data.file, draft: t.draft === tab.draft ? result.data.file.content : t.draft } : t)),
      );
      setListing((current) =>
        current
          ? { ...current, files: current.files.map((f) => (f.id === result.data.file.id ? { ...result.data.file } : f)) }
          : current,
      );
      if (!target) flash(`Guardado ${fileName(tab.file.path)} (versión ${result.data.file.version})`);
    },
    [active, saving],
  );

  // Autoguardado: 2 segundos después de dejar de escribir.
  useEffect(() => {
    if (!autosave || !active || !isDirty(active)) return;
    const timer = window.setTimeout(() => void save(active), 2000);
    return () => window.clearTimeout(timer);
  }, [autosave, active, save]);

  function toggleAutosave(on: boolean) {
    setAutosave(on);
    try {
      window.localStorage.setItem(AUTOSAVE_KEY, on ? '1' : '0');
    } catch {
      // Se aplica solo a esta visita.
    }
  }

  async function createFile(folder: string) {
    const example =
      folder === 'templates'
        ? 'componentes/tarjeta.html o layouts/marco.html'
        : folder === 'pages'
          ? 'guia.html o ayuda.md'
          : folder === 'scripts'
            ? 'menu.js'
            : folder === 'config'
              ? 'menu.json'
              : folder === 'icons'
                ? 'dado.svg (se usa con {{ "dado" | icono }})'
                : 'extra.css o partes/botones.scss';
    const name = window.prompt(`Nombre del archivo nuevo en ${folder}/ (por ejemplo: ${example}):`);
    if (!name) return;
    const result = await api<{ file: CustomizationFile }>(`/customization/files${envQuery}`, {
      method: 'POST',
      body: { path: `${folder}/${name.trim().replace(/^\/+/, '')}` },
    });
    if (!result.ok) return setError(result.message);
    await reload();
    setTabs((current) => [...current, { file: result.data.file, draft: result.data.file.content }]);
    setActiveId(result.data.file.id);
  }

  /** Copia el CSS base de Goblins a styles/base.css, para partir de él (sobre todo con "cssBase": false). */
  async function copyBaseCss() {
    if (listing?.files.some((file) => file.path === 'styles/base.css')) {
      return setError('Ya existe styles/base.css: bórralo o cámbiale el nombre antes de copiar el CSS base otra vez.');
    }
    const response = await fetch('/goblins-base.css').catch(() => null);
    if (!response?.ok) return setError('No se pudo leer el CSS base de Goblins.');
    const content = `/* Copia del CSS base de Goblins (${new Date().toLocaleDateString('es-ES')}). Edítalo a tu gusto; para que no se\n   apliquen los dos, pon "cssBase": false en config/theme.json. */\n\n${await response.text()}`;
    const result = await api<{ file: CustomizationFile }>(`/customization/files${envQuery}`, { method: 'POST', body: { path: 'styles/base.css', content } });
    if (!result.ok) return setError(result.message);
    await reload();
    setTabs((current) => [...current, { file: result.data.file, draft: result.data.file.content }]);
    setActiveId(result.data.file.id);
    flash('CSS base copiado en styles/base.css');
  }

  async function moveFile(summary: CustomizationFileSummary) {
    const path = window.prompt('Nueva ruta (puedes cambiar el nombre o la carpeta):', summary.path);
    if (!path || path === summary.path) return;
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${summary.id}`, { method: 'PATCH', body: { path } });
    if (!result.ok) return setError(result.message);
    setTabs((current) => current.map((t) => (t.file.id === summary.id ? { ...t, file: { ...t.file, path: result.data.file.path } } : t)));
    await reload();
  }

  async function duplicateFile(summary: CustomizationFileSummary) {
    const dot = summary.path.lastIndexOf('.');
    const suggestion = `${summary.path.slice(0, dot)}-copia${summary.path.slice(dot)}`;
    const path = window.prompt('Ruta de la copia:', suggestion);
    if (!path) return;
    const result = await api(`/customization/files/${summary.id}/duplicate`, { method: 'POST', body: { path } });
    if (!result.ok) return setError(result.message);
    await reload();
  }

  async function deleteFile(summary: CustomizationFileSummary) {
    if (!window.confirm(`¿Borrar ${summary.path}? Se borra también su historial y no se puede deshacer.`)) return;
    const result = await api(`/customization/files/${summary.id}`, { method: 'DELETE' });
    if (!result.ok) return setError(result.message);
    setTabs((current) => current.filter((t) => t.file.id !== summary.id));
    if (activeId === summary.id) setActiveId(undefined);
    await reload();
  }

  async function resetToOriginal(tab: OpenFile) {
    const warning = isDirty(tab) ? ' Tus cambios sin guardar se perderán.' : '';
    if (!window.confirm(`¿Volver a la plantilla original de ${tab.file.path}? Lo actual queda en el historial.${warning}`)) return;
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${tab.file.id}/original`, { method: 'POST' });
    if (!result.ok) return setError(result.message);
    replaceFile(result.data.file);
    flash(`Plantilla original recuperada (versión ${result.data.file.version}). Publica para verla en el foro.`);
    void reload();
  }

  async function exportAll() {
    const result = await api<unknown>(`/customization/export${envQuery}`);
    if (!result.ok) return setError(result.message);
    const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const theme = (listing?.environment.name ?? 'tema').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tema';
    link.download = `tema-${theme}-${window.location.hostname.split('.')[0]}-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    let files: unknown;
    try {
      files = (JSON.parse(await file.text()) as { files?: unknown }).files;
    } catch {
      return setError('Ese archivo no es una exportación de Goblins (JSON no válido).');
    }
    if (!Array.isArray(files)) return setError('Ese archivo no es una exportación de Goblins (no tiene «files»).');
    if (!window.confirm(`Importar ${files.length} archivos. Los que ya existen se guardarán como versión nueva; no se borra nada. ¿Seguir?`)) return;
    const result = await api<{ created: number; updated: number; unchanged: number; errors: { path: string; message: string }[] }>(
      `/customization/import${envQuery}`,
      { method: 'POST', body: { files } },
    );
    if (!result.ok) return setError(result.message);
    const { created, updated, unchanged, errors } = result.data;
    flash(`Importado: ${created} nuevos, ${updated} actualizados, ${unchanged} sin cambios.`);
    if (errors.length) setError(`No se pudieron importar: ${errors.map((e) => `${e.path} (${e.message})`).join('; ')}`);
    setTabs([]);
    setActiveId(undefined);
    await reload();
  }

  const byFolder = useMemo(() => {
    const groups = new Map<string, CustomizationFileSummary[]>();
    for (const file of listing?.files ?? []) {
      const folder = file.path.split('/')[0]!;
      groups.set(folder, [...(groups.get(folder) ?? []), file]);
    }
    return groups;
  }, [listing]);

  if (!listing) return error ? <p className="error">{error}</p> : <p className="notice">Cargando…</p>;

  return (
    <>
      <h2 className="page-title">Personalización</h2>
      <p className="muted small-text">
        Lo que guardas aquí no se ve en el foro hasta que pulsas «Publicar»; con «Vista previa» lo ves antes solo tú.
        Nada de esto se aplica a Administración.
      </p>
      <div className="environment-bar">
        <label>
          Tema{' '}
          <select value={listing.environment.id} onChange={(e) => void switchEnvironment(e.target.value)}>
            {(environments.length ? environments : [listing.environment]).map((environment) => (
              <option key={environment.id} value={environment.id}>
                {environment.name}
                {environment.isMain ? ' (principal)' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="secondary small" onClick={() => void createEnvironment()}>
          Duplicar como tema nuevo…
        </button>
        <button type="button" className="link-button small-text" onClick={() => void renameEnvironment()}>
          Renombrar
        </button>
        {!listing.environment.isMain && (
          <button type="button" className="link-button small-text" onClick={() => void deleteEnvironment()}>
            Borrar tema
          </button>
        )}
        <span className="muted small-text">
          Cada tema es una copia completa (plantillas, estilos, scripts y apariencia): prueba sin tocar el foro y publica el que quieras.
        </span>
      </div>
      <PublishBar
        environment={listing.environment}
        unsaved={tabs.filter(isDirty).map((t) => t.file.path)}
        onOpenFile={(path) => {
          const file = listing.files.find((f) => f.path === path);
          if (file) void openFile(file);
        }}
        more={
          <>
            <div className="row-actions">
              <button type="button" className="secondary small" onClick={() => void exportAll()}>
                Exportar este tema
              </button>
              <button type="button" className="secondary small" onClick={() => importInput.current?.click()}>
                Importar a este tema…
              </button>
              <label className="inline-check">
                <input type="checkbox" checked={autosave} onChange={(e) => toggleAutosave(e.target.checked)} /> Guardar automáticamente
              </label>
            </div>
            <div className="row-actions">
              <a href="/goblins-base.css" target="_blank" rel="noopener" className="button-link secondary small">
                Ver el CSS base
              </a>
              <button type="button" className="secondary small" onClick={() => void copyBaseCss()}>
                Copiar el CSS base a styles/base.css
              </button>
            </div>
            <p className="muted small-text">
              {listing.usage.files}/{listing.limits.maxFiles} archivos · {Math.round(listing.usage.chars / 1000)} de{' '}
              {listing.limits.maxTotalChars / 1000} mil caracteres
            </p>
            <details className="small-text custom-help">
              <summary>¿Qué hace cada archivo?</summary>
              <ul>
                <li>
                  <code>styles/main.scss</code> se compila a CSS (puede traer otros con <code>@use</code>); los <code>.css</code> de
                  styles/ van detrás, <code>custom.css</code> el último.
                </li>
                <li>
                  <code>scripts/*.js</code> corren <strong>aislados</strong>: no ven la página ni los datos de nadie, y hablan con
                  el foro con <code>goblins</code>: <code>goblins.zona("dado", "&lt;b&gt;6&lt;/b&gt;")</code> rellena los{' '}
                  <code>{'<div data-goblins-zona="dado">'}</code> de tus plantillas,{' '}
                  <code>{'goblins.on("accion", ({ nombre, valor }) => …)'}</code> responde a los clics en elementos con{' '}
                  <code>data-goblins-accion</code>, y también <code>goblins.css(…)</code>, <code>goblins.clase(selector, clase)</code>,{' '}
                  <code>{'goblins.on("navegacion", …)'}</code>, <code>goblins.pagina.ruta</code> y <code>goblins.usuario</code>.
                </li>
                <li>
                  <code>scripts/confianza/*.js</code> se ejecutan <strong>en la página</strong> (pueden tocarla entera; el evento{' '}
                  <code>goblins:navegacion</code> avisa de cada cambio de página), pero nunca en mensajes privados, avisos,
                  perfiles, cuenta ni personajes, ni en Administración.
                </li>
                <li>
                  <code>templates/header.html</code>, <code>footer.html</code>, <code>home.html</code> (encima de la portada) y{' '}
                  <code>sidebar.html</code> (barra lateral) son zonas HTML. Los comentarios no se publican.
                </li>
                <li>
                  <code>templates/portada.html</code>, <code>foro.html</code>, <code>tema.html</code>, <code>mensaje.html</code>{' '}
                  (cada mensaje de un tema), <code>perfil.html</code>, <code>avisos.html</code>, <code>privados.html</code> (lista de mensajes privados), <code>conversacion.html</code>,{' '}
                  <code>nueva_conversacion.html</code>, <code>temas_usuario.html</code>, <code>mensajes_usuario.html</code> y{' '}
                  <code>miembros.html</code> (el directorio de miembros) son las páginas enteras, ya hechas con el diseño actual: cambia, mueve o quita lo que quieras (también los <code>{'{{ componentes.… }}'}</code>, que son los
                  botones y formularios). «Volver a la original» las recupera. Si una falla, el foro usa el diseño de Goblins.
                </li>
                <li>
                  <code>templates/login.html</code> y <code>registro.html</code> las ve quien aún no ha entrado: llevan tu CSS
                  y tus variables propias, pero <strong>nunca tu JavaScript</strong>, y de su HTML se quitan scripts,
                  formularios, campos y atributos <code>on…</code> (para que nadie pueda leer las contraseñas). Para verlas
                  hay que salir de la cuenta.
                </li>
                <li>
                  <code>icons/nombre.svg</code> son iconos propios: en las plantillas,{' '}
                  <code>{'{{ "nombre" | icono }}'}</code> (o <code>{'{{ "dados" | icono: 24 }}'}</code> con tamaño). Sin
                  subir nada tienes los de Lucide, también por su nombre en español (dados, espadas, corona…); uno propio
                  con el mismo nombre los sustituye en todas las plantillas. Al publicar se limpian (sin scripts ni enlaces).
                </li>
                <li>
                  <code>templates/barra_lateral.html</code> es la barra lateral entera: marca, cuenta, menú (puedes añadir o quitar
                  enlaces, o mostrarlos solo a algunos). En Administración siempre se ve la de Goblins.
                </li>
                <li>
                  <code>templates/componentes/nombre.html</code> son piezas reutilizables: se ponen en cualquier plantilla con{' '}
                  <code>{'{% incluir "nombre" titulo: "…" %}'}</code>. <code>templates/layouts/nombre.html</code> son marcos con
                  huecos <code>{'{% bloque contenido %}…{% finbloque %}'}</code> que una plantilla usa con{' '}
                  <code>{'{% extender "nombre" %}'}</code>. Nombres en minúsculas, sin subcarpetas.
                </li>
                <li>
                  <code>pages/nombre.html</code> o <code>.md</code> se abre en <code>/p/nombre</code>; el título sale del primer
                  encabezado.
                </li>
                <li>
                  Las zonas y las páginas son <strong>plantillas</strong>: <code>{'{{ comunidad.nombre }}'}</code>,{' '}
                  <code>{'{% si usuario.es_admin %}…{% finsi %}'}</code>, <code>{'{% para tema en ultimos_temas %}…{% finpara %}'}</code>.
                  El botón «Variables» del editor las explica y las inserta; ahí también creas tus variables propias.
                </li>
                <li>
                  <code>config/theme.json</code> es la <strong>apariencia del tema</strong>: se abre en un editor visual
                  (colores, tipografías, redondeos, sombras, fondo y ajustes para móvil) y con «Código» ves el JSON. También
                  elige la librería CSS (tailwind, bootstrap, bulma, foundation, uikit, pure, milligram, skeleton, pico, spectre
                  o ninguna). Con{' '}
                  <code>{'"cssBase": false'}</code> las páginas del foro dejan de llevar el CSS de Goblins y todo el aspecto es
                  tuyo (Administración lo conserva). Con <code>true</code> (lo normal) sigue puesto y tu CSS cambia solo lo que
                  quieras; «Más» › «Ver el CSS base» enseña qué clases usa.
                </li>
              </ul>
            </details>
          </>
        }
      />
      <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={(e) => void importFile(e)} />
      {error && (
        <p className="error">
          {error}{' '}
          <button type="button" className="link-button" onClick={() => setError(undefined)}>
            Cerrar
          </button>
        </p>
      )}
      {notice && <p className="success">{notice}</p>}

      <div className="custom-layout">
        <nav className={explorerOpen ? 'card file-explorer open' : 'card file-explorer'} aria-label="Archivos">
          <button type="button" className="explorer-toggle" aria-expanded={explorerOpen} onClick={() => setExplorerOpen(!explorerOpen)}>
            <span>Archivos</span>
            <code>{active ? active.file.path : 'elige uno'}</code>
            <span aria-hidden="true">{explorerOpen ? '▴' : '▾'}</span>
          </button>
          <div className="explorer-body">
            <div className="explorer-tabs" role="tablist" aria-label="Carpetas">
              {EXPLORER_TABS.map((tab) => (
                <button
                  key={tab.folder}
                  type="button"
                  role="tab"
                  aria-selected={explorerTab === tab.folder}
                  className={explorerTab === tab.folder ? 'explorer-tab active' : 'explorer-tab'}
                  title={tab.hint}
                  onClick={() => setExplorerTab(tab.folder)}
                >
                  {tab.label}
                  <span className="folder-count">{byFolder.get(tab.folder)?.length ?? 0}</span>
                </button>
              ))}
            </div>
            {(() => {
              const files = byFolder.get(explorerTab) ?? [];
              const groups =
                explorerTab === 'templates'
                  ? groupTemplates(files)
                  : explorerTab === 'scripts'
                    ? groupScripts(files)
                    : [{ title: '', items: files.map((file) => ({ file, label: file.path.slice(explorerTab.length + 1) })) }];
              return (
                <>
                  {groups.map((group) => (
                    <div key={group.title || 'todo'} className="explorer-group">
                      {group.title && <p className="explorer-group-title">{group.title}</p>}
                      <ul>
                        {group.items.map(({ file, label }) => {
                          const tab = tabs.find((t) => t.file.id === file.id);
                          return (
                            <li key={file.id} className={file.id === activeId ? 'file-row active' : 'file-row'}>
                              <button type="button" className="link-button file-name" title={file.path} onClick={() => void openFile(file)}>
                                {label}
                                {tab && isDirty(tab) ? ' •' : ''}
                              </button>
                              <span className="file-actions">
                                <button type="button" className="link-button" title="Renombrar o mover" aria-label={`Renombrar o mover ${file.path}`} onClick={() => void moveFile(file)}>
                                  ✎
                                </button>
                                <button type="button" className="link-button" title="Duplicar" aria-label={`Duplicar ${file.path}`} onClick={() => void duplicateFile(file)}>
                                  ⧉
                                </button>
                                <button type="button" className="link-button" title="Borrar" aria-label={`Borrar ${file.path}`} onClick={() => void deleteFile(file)}>
                                  ×
                                </button>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  {files.length === 0 && <p className="muted small-text">Vacía</p>}
                  <button type="button" className="link-button explorer-new" onClick={() => void createFile(explorerTab)}>
                    + Nuevo archivo
                  </button>
                </>
              );
            })()}
          </div>
        </nav>

        <section className="editor-area">
          {tabs.length > 0 && (
            <div className="file-tabs" role="tablist" aria-label="Archivos abiertos">
              {tabs.map((tab) => (
                <span key={tab.file.id} className={tab.file.id === activeId ? 'file-tab active' : 'file-tab'}>
                  <button type="button" className="link-button" role="tab" aria-selected={tab.file.id === activeId} title={tab.file.path} onClick={() => { setActiveId(tab.file.id); setShowHistory(false); }}>
                    {fileName(tab.file.path)}
                    {isDirty(tab) ? ' •' : ''}
                  </button>
                  <button type="button" className="link-button tab-close" aria-label={`Cerrar ${fileName(tab.file.path)}`} onClick={() => closeTab(tab.file.id)}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {!active ? (
            <div className="card">
              <p className="notice">Elige un archivo en «Archivos» para editarlo.</p>
            </div>
          ) : (
            <div className="card editor-card">
              <div className="editor-toolbar">
                <code>{active.file.path}</code>
                <span className="muted small-text">
                  versión {active.file.version} · {formatDate(active.file.updatedAt)}
                  {active.file.updatedByName ? ` · ${active.file.updatedByName}` : ''}
                </span>
                <span className="toolbar-actions">
                  {active.file.path === 'config/theme.json' && !showHistory && (
                    <button type="button" className="secondary small" onClick={() => setThemeVisual(!themeVisual)}>
                      {themeVisual ? 'Código' : 'Editor visual'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={showVariables ? 'small' : 'secondary small'}
                    onClick={() => setShowVariables(!showVariables)}
                    title="Variables y fragmentos para las plantillas"
                  >
                    Variables
                  </button>
                  {listing.originals.includes(active.file.path) && (
                    <button type="button" className="secondary small" onClick={() => void resetToOriginal(active)}>
                      Volver a la original
                    </button>
                  )}
                  <button type="button" className="secondary small" onClick={() => setShowHistory(!showHistory)}>
                    {showHistory ? 'Volver al editor' : 'Historial'}
                  </button>
                  <button type="button" className="small" disabled={!isDirty(active) || saving} onClick={() => void save()}>
                    {saving ? 'Guardando…' : isDirty(active) ? 'Guardar' : 'Guardado'}
                  </button>
                </span>
              </div>
              {active.file.problems.length > 0 && (
                <ul className="file-problems">
                  {active.file.problems.map((problem, index) => (
                    <li key={index} className="error">
                      {problem.line ? `Línea ${problem.line}: ` : ''}
                      {problem.message}
                    </li>
                  ))}
                </ul>
              )}
              {showHistory ? (
                <History
                  key={active.file.id}
                  open={active}
                  onRestored={(file) => {
                    replaceFile(file);
                    setShowHistory(false);
                    flash(`Restaurada como versión ${file.version}`);
                    void reload();
                  }}
                  onError={setError}
                />
              ) : active.file.path === 'config/theme.json' && themeVisual ? (
                <AppearanceEditor
                  value={active.draft}
                  onChange={(content) =>
                    setTabs((current) => current.map((t) => (t.file.id === active.file.id ? { ...t, draft: content } : t)))
                  }
                />
              ) : (
                <div className={showVariables ? 'editor-with-variables' : undefined}>
                  <CodeFileEditor
                    key={active.file.id}
                    path={active.file.path}
                    value={active.draft}
                    insert={insert}
                    onChange={(content) =>
                      setTabs((current) => current.map((t) => (t.file.id === active.file.id ? { ...t, draft: content } : t)))
                    }
                    onSave={() => void save()}
                  />
                  {showVariables && (
                    <VariablesPanel
                      path={active.file.path}
                      customIcons={(listing?.files ?? [])
                        .map((file) => /^icons\/([a-z0-9_-]+)\.svg$/.exec(file.path)?.[1])
                        .filter((name): name is string => Boolean(name))}
                      onInsert={(text) => setInsert({ text, id: Date.now() })}
                      onVariablesSaved={(file) => {
                        if (tabs.some((t) => t.file.id === file.id)) replaceFile({ ...file, problems: [] });
                        void reload();
                        flash('Variables guardadas');
                      }}
                    />
                  )}
                </div>
              )}
              <p className="muted small-text">Ctrl+S guarda · Ctrl+F busca · Ctrl+H reemplaza · Ctrl+Espacio sugiere.</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

/** Historial de un archivo: versiones, comparación con lo que hay en el editor y restaurar. */
function History({
  open,
  onRestored,
  onError,
}: {
  open: OpenFile;
  onRestored: (file: CustomizationFile) => void;
  onError: (message: string) => void;
}) {
  const [versions, setVersions] = useState<CustomizationVersion[] | undefined>();
  const [selected, setSelected] = useState<{ version: number; content: string } | undefined>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ versions: CustomizationVersion[] }>(`/customization/files/${open.file.id}/versions`).then((result) => {
      if (result.ok) setVersions(result.data.versions);
      else onError(result.message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.file.id, open.file.version]);

  async function pick(version: number) {
    const result = await api<{ version: number; content: string }>(`/customization/files/${open.file.id}/versions/${version}`);
    if (!result.ok) return onError(result.message);
    setSelected(result.data);
  }

  async function restore() {
    if (!selected) return;
    if (open.draft !== open.file.content && !window.confirm('Tienes cambios sin guardar en este archivo y se perderán. ¿Restaurar igualmente?')) return;
    setBusy(true);
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${open.file.id}/versions/${selected.version}/restore`, {
      method: 'POST',
    });
    setBusy(false);
    if (!result.ok) return onError(result.message);
    onRestored(result.data.file);
  }

  if (!versions) return <p className="notice">Cargando el historial…</p>;
  return (
    <div className="history">
      <ul className="version-list">
        {versions.map((v) => (
          <li key={v.version} className={selected?.version === v.version ? 'active' : undefined}>
            <button type="button" className="link-button" onClick={() => void pick(v.version)}>
              Versión {v.version}
            </button>{' '}
            <span className="muted small-text">
              {formatDate(v.createdAt)}
              {v.createdByName ? ` · ${v.createdByName}` : ''} · {v.size} caracteres
              {v.note ? ` · ${v.note}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {selected ? (
        <>
          <div className="row-actions">
            <strong>Versión {selected.version}</strong>
            <span className="muted small-text">(izquierda) frente a lo que hay ahora en el editor (derecha)</span>
            {selected.version !== open.file.version && (
              <button type="button" className="small" disabled={busy} onClick={() => void restore()}>
                Restaurar esta versión
              </button>
            )}
          </div>
          <VersionDiff path={open.file.path} before={selected.content} after={open.draft} />
        </>
      ) : (
        <p className="muted">Elige una versión para compararla con lo que hay ahora y, si quieres, restaurarla.</p>
      )}
      <p className="muted small-text">Se guardan las últimas versiones de cada archivo; restaurar crea una versión nueva.</p>
    </div>
  );
}

type BuildResponse = { ok: true; site: SiteCustomization } | { ok: false; problems: CompileProblem[] };

/**
 * Comprobar, ver la vista previa y publicar. Los errores (SCSS, JS, JSON) salen con su archivo y
 * línea, y se pueden abrir con un clic. Debajo, las publicaciones anteriores para volver a una.
 */
function PublishBar({
  environment,
  unsaved,
  onOpenFile,
  more,
}: {
  environment: CustomizationEnvironment;
  unsaved: string[];
  onOpenFile: (path: string) => void;
  more?: ReactNode;
}) {
  const [problems, setProblems] = useState<CompileProblem[]>([]);
  const [status, setStatus] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [publications, setPublications] = useState<CustomizationPublication[] | undefined>();
  const [showHistory, setShowHistory] = useState(false);
  /** Publicar (y volver a otra publicación o quitarla) es otro permiso: customization.publish. */
  const canPublish = Boolean(useAdminTools()?.includes('customization.publish'));

  const loadPublications = useCallback(async () => {
    const result = await api<{ publications: CustomizationPublication[] }>('/customization/publications');
    if (result.ok) setPublications(result.data.publications);
  }, []);

  useEffect(() => {
    void loadPublications();
  }, [loadPublications]);

  function confirmUnsaved(action: string): boolean {
    if (unsaved.length === 0) return true;
    return window.confirm(`Hay cambios sin guardar en ${unsaved.join(', ')}; no entrarán en ${action}. ¿Seguir?`);
  }

  /** Comprueba el entorno y, si se pide, abre la vista previa (como administrador o como miembro). */
  async function check(openPreview: false | 'admin' | 'miembro') {
    if (!confirmUnsaved(openPreview ? 'la vista previa' : 'la comprobación')) return;
    setBusy(openPreview ? 'preview' : 'check');
    setStatus(undefined);
    const result = await api<BuildResponse>(`/customization/preview?entorno=${environment.id}`);
    setBusy(undefined);
    if (!result.ok) return setStatus(result.message);
    if (!result.data.ok) return setProblems(result.data.problems);
    setProblems([]);
    if (openPreview) {
      const como = openPreview === 'miembro' ? '&como=miembro' : '';
      window.open(`/?vista-previa=1&entorno=${environment.id}${como}`, '_blank', 'noopener');
    } else setStatus('Todo correcto: se puede publicar.');
  }

  async function publish() {
    if (!confirmUnsaved('la publicación')) return;
    const current = publications?.find((p) => p.isActive);
    const replaces = current
      ? `\n\nSustituye a lo que hay publicado ahora${current.environmentName ? ` (desde «${current.environmentName}»` : ' ('}, ${formatDate(current.createdAt)}). Podrás volver a ello desde «Publicaciones».`
      : '';
    if (!window.confirm(`¿Publicar el tema «${environment.name}»? Todas las páginas del foro pasarán a usarlo.${replaces}`)) return;
    setBusy('publish');
    setStatus(undefined);
    const result = await api<BuildResponse>(`/customization/publish?entorno=${environment.id}`, { method: 'POST' });
    setBusy(undefined);
    if (!result.ok) return setStatus(result.message);
    if (!result.data.ok) return setProblems(result.data.problems);
    setProblems([]);
    setStatus('Publicado. Recarga cualquier página del foro para verlo.');
    await loadPublications();
  }

  async function activate(publication: CustomizationPublication) {
    if (!window.confirm('¿Volver a esta publicación? El foro pasará a usarla ahora mismo.')) return;
    const result = await api(`/customization/publications/${publication.id}/activate`, { method: 'POST' });
    if (!result.ok) return setStatus(result.message);
    setStatus('Hecho: el foro usa esa publicación.');
    await loadPublications();
  }

  async function unpublish() {
    if (!window.confirm('¿Quitar la personalización del foro? Vuelve el aspecto de Goblins; podrás reactivarla desde el historial.')) return;
    const result = await api('/customization/unpublish', { method: 'POST' });
    if (!result.ok) return setStatus(result.message);
    setStatus('Personalización quitada del foro.');
    await loadPublications();
  }

  const active = publications?.find((p) => p.isActive);
  return (
    <div className="card publish-bar">
      <div className="row-actions">
        <button type="button" className="secondary small" disabled={Boolean(busy)} onClick={() => void check(false)}>
          {busy === 'check' ? 'Comprobando…' : 'Comprobar'}
        </button>
        <button type="button" className="secondary small" disabled={Boolean(busy)} onClick={() => void check('admin')}>
          {busy === 'preview' ? 'Preparando…' : 'Vista previa'}
        </button>
        <button
          type="button"
          className="link-button small-text"
          disabled={Boolean(busy)}
          title="Abre la vista previa viendo las plantillas como un miembro normal (sin lo de administrador)"
          onClick={() => void check('miembro')}
        >
          como miembro
        </button>
        {canPublish ? (
          <button type="button" className="small" disabled={Boolean(busy)} onClick={() => void publish()}>
            {busy === 'publish' ? 'Publicando…' : `Publicar «${environment.name}»`}
          </button>
        ) : (
          <span className="muted small-text" title="Publicar es otro permiso («Publicar la personalización»)">
            Puedes editar y ver la vista previa; publicar lo hace quien tenga ese permiso.
          </span>
        )}
        <span className="muted small-text">
          {active
            ? `Publicado: ${active.environmentName ? `«${active.environmentName}», ` : ''}${formatDate(active.createdAt)}${active.createdByName ? ` por ${active.createdByName}` : ''} · librería ${active.library}`
            : 'Sin publicar: el foro usa el aspecto de Goblins.'}
        </span>
        {publications && publications.length > 0 && (
          <button type="button" className="link-button small-text" onClick={() => setShowHistory(!showHistory)}>
            {showHistory ? 'Ocultar publicaciones' : `Publicaciones (${publications.length})`}
          </button>
        )}
        {more && (
          <details className="more-menu">
            <summary className="secondary small">Más</summary>
            <div className="more-panel">{more}</div>
          </details>
        )}
      </div>
      {status && <p className="success">{status}</p>}
      {problems.length > 0 && (
        <div className="error">
          <strong>No se puede publicar todavía:</strong>
          <ul className="file-problems">
            {problems.map((problem, index) => (
              <li key={index}>
                <button type="button" className="link-button" onClick={() => onOpenFile(problem.file)}>
                  {problem.file}
                  {problem.line ? `:${problem.line}` : ''}
                </button>{' '}
                {problem.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {showHistory && publications && (
        <ul className="version-list">
          {publications.map((p) => (
            <li key={p.id} className={p.isActive ? 'active' : undefined}>
              {formatDate(p.createdAt)}
              {p.createdByName ? ` · ${p.createdByName}` : ''}
              {p.environmentName ? ` · «${p.environmentName}»` : ''} · librería {p.library} · {p.cssSize} car. de CSS
              {p.isActive ? (
                <>
                  {' · '}
                  <strong>activa</strong>{' '}
                  {canPublish && (
                    <button type="button" className="link-button" onClick={() => void unpublish()}>
                      quitar del foro
                    </button>
                  )}
                </>
              ) : (
                <>
                  {' '}
                  {canPublish && (
                    <button type="button" className="link-button" onClick={() => void activate(p)}>
                      volver a esta
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

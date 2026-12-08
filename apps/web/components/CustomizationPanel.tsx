'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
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
import { useAdminMenu } from './AdminShell';
import { Icon } from './Icon';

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

/** Carpetas del explorador, en este orden. */
const FOLDERS = [
  { folder: 'templates', label: 'Plantillas', hint: 'El HTML de cada página del foro (templates/)' },
  { folder: 'styles', label: 'Estilos', hint: 'CSS y SCSS (styles/)' },
  { folder: 'scripts', label: 'JavaScript', hint: 'Scripts del foro (scripts/)' },
  { folder: 'pages', label: 'Páginas propias', hint: 'Páginas en /p/… (pages/)' },
  { folder: 'config', label: 'Ajustes', hint: 'Apariencia y configuración en JSON (config/)' },
  { folder: 'icons', label: 'Iconos', hint: 'Iconos SVG propios (icons/): {{ "nombre" | icono }}' },
] as const;
type Folder = (typeof FOLDERS)[number]['folder'];

/** Grupos de la carpeta Plantillas: archivo de templates/ → nombre legible. */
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
    title: 'Marco (en todas las páginas)',
    files: { barra_lateral: 'Barra lateral', header: 'Cabecera', footer: 'Pie', home: 'Extra de la portada', sidebar: 'Extra de la barra' },
  },
  { title: 'Entrar y registrarse', files: { login: 'Entrar', registro: 'Crear cuenta' } },
];

/** Nombres legibles de archivos conocidos fuera de templates/. */
const KNOWN_LABELS: Record<string, string> = {
  'config/theme.json': 'Apariencia (colores y letras)',
  'config/variables.json': 'Variables propias',
  'styles/main.scss': 'main.scss (principal)',
  'styles/custom.css': 'custom.css (va el último)',
};

const TEMPLATE_LABELS: Record<string, string> = Object.fromEntries(
  TEMPLATE_GROUPS.flatMap((group) => Object.entries(group.files).map(([name, label]) => [`templates/${name}.html`, label])),
);

/** Nombre legible de un archivo (o su nombre sin la carpeta). */
function labelFor(path: string): string {
  if (KNOWN_LABELS[path]) return KNOWN_LABELS[path];
  if (TEMPLATE_LABELS[path]) return TEMPLATE_LABELS[path];
  const part = /^templates\/(componentes|layouts)\/(.+?)(\.html)?$/.exec(path);
  if (part) return `${part[2]} · ${part[1] === 'componentes' ? 'componente' : 'layout'}`;
  if (path.startsWith('scripts/confianza/')) return path.slice('scripts/confianza/'.length);
  return path.slice(path.indexOf('/') + 1);
}

interface FileGroup {
  title: string;
  items: CustomizationFileSummary[];
}

/** Agrupa los archivos de una carpeta (Plantillas y JavaScript tienen subgrupos). */
function groupFiles(folder: Folder, files: CustomizationFileSummary[]): FileGroup[] {
  if (folder === 'scripts') {
    return [
      { title: 'Aislados', items: files.filter((file) => !file.path.startsWith('scripts/confianza/')) },
      { title: 'De confianza (tocan la página)', items: files.filter((file) => file.path.startsWith('scripts/confianza/')) },
    ].filter((group) => group.items.length > 0);
  }
  if (folder !== 'templates') return [{ title: '', items: files }];
  const used = new Set<string>();
  const groups: FileGroup[] = TEMPLATE_GROUPS.map((group) => ({
    title: group.title,
    items: Object.keys(group.files).flatMap((name) => {
      const file = files.find((f) => f.path === `templates/${name}.html`);
      if (!file) return [];
      used.add(file.id);
      return [file];
    }),
  }));
  const parts = files.filter((f) => /^templates\/(componentes|layouts)\//.test(f.path));
  parts.forEach((file) => used.add(file.id));
  groups.push({ title: 'Piezas (componentes y layouts)', items: parts });
  groups.push({ title: 'Otras', items: files.filter((f) => !used.has(f.id)) });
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

type BuildResponse = { ok: true; site: SiteCustomization } | { ok: false; problems: CompileProblem[] };
type SidePanel = 'help' | 'publications';

/**
 * Menú desplegable: un botón y un panel que se cierra al elegir, al pulsar fuera o con Escape.
 * children recibe close() para cerrarlo desde cada opción.
 */
function Menu({
  label,
  title,
  className = 'secondary small',
  align = 'right',
  children,
}: {
  label: ReactNode;
  title?: string;
  className?: string;
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="ws-menu" ref={box}>
      <button type="button" className={className} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className={`ws-menu-panel ${align}`} role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Una opción de Menu. */
function MenuItem({ onSelect, close, children, danger }: { onSelect: () => void; close: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? 'ws-plain ws-menu-item danger' : 'ws-plain ws-menu-item'}
      onClick={() => {
        close();
        onSelect();
      }}
    >
      {children}
    </button>
  );
}

/**
 * Personalización como espacio de trabajo a pantalla completa:
 * - arriba, una sola barra: menú de Administración, el tema que se edita (con sus acciones),
 *   el estado de lo publicado, vista previa, publicar y ayuda;
 * - a la izquierda, los archivos por carpetas (se puede plegar);
 * - en el centro, las pestañas y el editor, que llena el alto y se desplaza por dentro;
 * - abajo, una barra de estado (autoguardado, atajos y espacio usado).
 * Lo que se guarda aquí aún no cambia el foro: eso llega al publicar.
 */
export function CustomizationPanel() {
  const openAdminMenu = useAdminMenu();
  const canPublish = Boolean(useAdminTools()?.includes('customization.publish'));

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
  const [explorerHidden, setExplorerHidden] = useState(false);
  /** En pantallas estrechas el explorador se pliega encima del editor. */
  const [explorerOpenMobile, setExplorerOpenMobile] = useState(true);
  const [openFolders, setOpenFolders] = useState<Set<Folder>>(() => new Set<Folder>(['templates']));
  const [filter, setFilter] = useState('');
  const [panel, setPanel] = useState<SidePanel | undefined>();
  const [insert, setInsert] = useState<{ text: string; id: number } | undefined>();
  const importInput = useRef<HTMLInputElement>(null);

  // Publicar: problemas de la última comprobación, publicaciones y qué se está haciendo.
  const [problems, setProblems] = useState<CompileProblem[]>([]);
  const [publications, setPublications] = useState<CustomizationPublication[] | undefined>();
  const [busy, setBusy] = useState<'check' | 'preview' | 'publish' | undefined>();

  const active = tabs.find((tab) => tab.file.id === activeId);

  // Al abrir un archivo (desde una pestaña, un error o al crearlo), su carpeta se despliega.
  const activeFolder = active?.file.path.split('/')[0] as Folder | undefined;
  useEffect(() => {
    if (!activeFolder || !FOLDERS.some((f) => f.folder === activeFolder)) return;
    setOpenFolders((current) => (current.has(activeFolder) ? current : new Set([...current, activeFolder])));
  }, [activeFolder]);

  const [environments, setEnvironments] = useState<CustomizationEnvironment[]>([]);
  const loadEnvironments = useCallback(async () => {
    const result = await api<{ environments: CustomizationEnvironment[] }>('/customization/environments');
    if (result.ok) setEnvironments(result.data.environments);
  }, []);

  const loadPublications = useCallback(async () => {
    const result = await api<{ publications: CustomizationPublication[] }>('/customization/publications');
    if (result.ok) setPublications(result.data.publications);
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
    void loadPublications();
    try {
      setAutosave(window.localStorage.getItem(AUTOSAVE_KEY) === '1');
    } catch {
      // Sin almacenamiento: el autoguardado empieza apagado.
    }
  }, [reload, loadEnvironments, loadPublications]);

  /** ?entorno=<id> del entorno abierto, para las llamadas que dependen de él. */
  const envQuery = listing ? `?entorno=${listing.environment.id}` : '';

  function flash(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice((current) => (current === message ? undefined : current)), 4000);
  }

  // ---------- Temas (entornos) ----------

  /** Cambia de entorno: cierra las pestañas (avisando si hay cambios sin guardar) y carga sus archivos. */
  async function switchEnvironment(id: string) {
    if (tabs.some(isDirty) && !window.confirm('Hay archivos con cambios sin guardar; se perderán al cambiar de tema. ¿Seguir?')) return;
    storeEnvironment(id);
    setTabs([]);
    setActiveId(undefined);
    setProblems([]);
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

  // ---------- Archivos ----------

  function replaceFile(file: CustomizationFile, keepDraft = false) {
    setTabs((current) =>
      current.map((tab) => (tab.file.id === file.id ? { file, draft: keepDraft ? tab.draft : file.content } : tab)),
    );
  }

  async function openFile(summary: CustomizationFileSummary) {
    setActiveId(summary.id);
    setShowHistory(false);
    setExplorerOpenMobile(false);
    if (tabs.some((tab) => tab.file.id === summary.id)) return;
    const result = await api<{ file: CustomizationFile }>(`/customization/files/${summary.id}`);
    if (!result.ok) return setError(result.message);
    setTabs((current) =>
      current.some((tab) => tab.file.id === summary.id) ? current : [...current, { file: result.data.file, draft: result.data.file.content }],
    );
  }

  function openPath(path: string) {
    const file = listing?.files.find((f) => f.path === path);
    if (file) void openFile(file);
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
            ? 'menu.js (o confianza/menu.js si debe tocar la página)'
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

  // ---------- Comprobar, vista previa y publicar ----------

  const unsaved = tabs.filter(isDirty).map((t) => t.file.path);

  function confirmUnsaved(action: string): boolean {
    if (unsaved.length === 0) return true;
    return window.confirm(`Hay cambios sin guardar en ${unsaved.join(', ')}; no entrarán en ${action}. ¿Seguir?`);
  }

  /** Comprueba el entorno y, si se pide, abre la vista previa (como administrador o como miembro). */
  async function check(openPreview: false | 'admin' | 'miembro') {
    if (!listing || !confirmUnsaved(openPreview ? 'la vista previa' : 'la comprobación')) return;
    setBusy(openPreview ? 'preview' : 'check');
    const result = await api<BuildResponse>(`/customization/preview?entorno=${listing.environment.id}`);
    setBusy(undefined);
    if (!result.ok) return setError(result.message);
    if (!result.data.ok) return setProblems(result.data.problems);
    setProblems([]);
    if (openPreview) {
      const como = openPreview === 'miembro' ? '&como=miembro' : '';
      window.open(`/?vista-previa=1&entorno=${listing.environment.id}${como}`, '_blank', 'noopener');
    } else flash('Todo correcto: se puede publicar.');
  }

  async function publish() {
    if (!listing || !confirmUnsaved('la publicación')) return;
    const current = publications?.find((p) => p.isActive);
    const replaces = current
      ? `\n\nSustituye a lo que hay publicado ahora${current.environmentName ? ` (desde «${current.environmentName}»` : ' ('}, ${formatDate(current.createdAt)}). Podrás volver a ello desde «Publicaciones».`
      : '';
    if (!window.confirm(`¿Publicar el tema «${listing.environment.name}»? Todas las páginas del foro pasarán a usarlo.${replaces}`)) return;
    setBusy('publish');
    const result = await api<BuildResponse>(`/customization/publish?entorno=${listing.environment.id}`, { method: 'POST' });
    setBusy(undefined);
    if (!result.ok) return setError(result.message);
    if (!result.data.ok) return setProblems(result.data.problems);
    setProblems([]);
    flash('Publicado. Recarga cualquier página del foro para verlo.');
    await loadPublications();
  }

  async function activatePublication(publication: CustomizationPublication) {
    if (!window.confirm('¿Volver a esta publicación? El foro pasará a usarla ahora mismo.')) return;
    const result = await api(`/customization/publications/${publication.id}/activate`, { method: 'POST' });
    if (!result.ok) return setError(result.message);
    flash('Hecho: el foro usa esa publicación.');
    await loadPublications();
  }

  async function unpublish() {
    if (!window.confirm('¿Quitar la personalización del foro? Vuelve el aspecto de Goblins; podrás reactivarla desde «Publicaciones».')) return;
    const result = await api('/customization/unpublish', { method: 'POST' });
    if (!result.ok) return setError(result.message);
    flash('Personalización quitada del foro.');
    await loadPublications();
  }

  // ---------- Explorador ----------

  const byFolder = useMemo(() => {
    const groups = new Map<string, CustomizationFileSummary[]>();
    for (const file of listing?.files ?? []) {
      const folder = file.path.split('/')[0]!;
      groups.set(folder, [...(groups.get(folder) ?? []), file]);
    }
    return groups;
  }, [listing]);

  function toggleFolder(folder: Folder) {
    setOpenFolders((current) => {
      const next = new Set(current);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  }

  if (!listing) return error ? <p className="error">{error}</p> : <p className="notice">Cargando…</p>;

  const activePublication = publications?.find((p) => p.isActive);
  const needle = filter.trim().toLocaleLowerCase('es');
  const matches = (file: CustomizationFileSummary) =>
    !needle || file.path.toLocaleLowerCase('es').includes(needle) || labelFor(file.path).toLocaleLowerCase('es').includes(needle);

  const explorer = (
    <nav className={explorerOpenMobile ? 'ws-explorer open' : 'ws-explorer'} aria-label="Archivos">
      <div className="ws-explorer-head">
        <strong>Archivos</strong>
        <button
          type="button"
          className="ws-plain ws-icon-button ws-only-wide"
          title="Plegar el explorador (más sitio para el editor)"
          aria-label="Plegar el explorador"
          onClick={() => setExplorerHidden(true)}
        >
          <Icon name="chevron-left" />
        </button>
        <button
          type="button"
          className="ws-plain ws-explorer-toggle ws-only-narrow"
          aria-expanded={explorerOpenMobile}
          onClick={() => setExplorerOpenMobile(!explorerOpenMobile)}
        >
          {active ? labelFor(active.file.path) : 'Elige un archivo'}
          <Icon name={explorerOpenMobile ? 'chevron-up' : 'chevron-down'} />
        </button>
      </div>
      <div className="ws-explorer-body">
        <label className="ws-filter">
          <Icon name="search" size={14} />
          <span className="visually-hidden">Buscar archivo</span>
          <input type="search" value={filter} placeholder="Buscar archivo…" onChange={(e) => setFilter(e.target.value)} />
        </label>
        {FOLDERS.map(({ folder, label, hint }) => {
          const all = byFolder.get(folder) ?? [];
          const files = all.filter(matches);
          if (needle && files.length === 0) return null;
          const open = Boolean(needle) || openFolders.has(folder);
          return (
            <section key={folder} className={open ? 'ws-folder open' : 'ws-folder'}>
              <div className="ws-folder-head">
                <button type="button" className="ws-plain ws-folder-toggle" aria-expanded={open} title={hint} onClick={() => toggleFolder(folder)}>
                  <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
                  <span>{label}</span>
                  <span className="ws-count">{all.length}</span>
                </button>
                <button
                  type="button"
                  className="ws-plain ws-icon-button"
                  title={`Nuevo archivo en ${folder}/`}
                  aria-label={`Nuevo archivo en ${label}`}
                  onClick={() => void createFile(folder)}
                >
                  <Icon name="plus" size={14} />
                </button>
              </div>
              {open && (
                <div className="ws-folder-body">
                  {groupFiles(folder, files).map((group) => (
                    <div key={group.title || 'todo'}>
                      {group.title && <p className="ws-group-title">{group.title}</p>}
                      <ul>
                        {group.items.map((file) => {
                          const tab = tabs.find((t) => t.file.id === file.id);
                          return (
                            <li key={file.id} className={file.id === activeId ? 'ws-file active' : 'ws-file'}>
                              <button type="button" className="ws-plain ws-file-name" title={file.path} onClick={() => void openFile(file)}>
                                {labelFor(file.path)}
                                {tab && isDirty(tab) && <span className="ws-dot" aria-label="sin guardar" />}
                              </button>
                              <Menu label="⋯" title={`Acciones de ${file.path}`} className="ws-plain ws-icon-button ws-file-more">
                                {(close) => (
                                  <>
                                    <p className="ws-menu-label">{file.path}</p>
                                    <MenuItem close={close} onSelect={() => void moveFile(file)}>
                                      Renombrar o mover…
                                    </MenuItem>
                                    <MenuItem close={close} onSelect={() => void duplicateFile(file)}>
                                      Duplicar…
                                    </MenuItem>
                                    <MenuItem close={close} danger onSelect={() => void deleteFile(file)}>
                                      Borrar
                                    </MenuItem>
                                  </>
                                )}
                              </Menu>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                  {all.length === 0 && <p className="ws-empty">Vacía</p>}
                  {folder === 'styles' && !needle && (
                    <p className="ws-folder-extra">
                      <a href="/goblins-base.css" target="_blank" rel="noopener">
                        Ver el CSS base
                      </a>
                      {' · '}
                      <button type="button" className="link-button" onClick={() => void copyBaseCss()}>
                        Copiarlo a base.css
                      </button>
                    </p>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </nav>
  );

  return (
    <div className="ws">
      {/* ---------- Barra superior: todo lo del tema en una sola fila ---------- */}
      <header className="ws-top">
        {openAdminMenu ? (
          <button type="button" className="ws-plain ws-icon-button" title="Menú de Administración" aria-label="Menú de Administración" onClick={openAdminMenu}>
            <Icon name="menu" size={18} />
          </button>
        ) : (
          <Link href="/admin" className="ws-icon-button" aria-label="Volver a Administración">
            <Icon name="arrow-left" size={18} />
          </Link>
        )}
        <h2 className="ws-title">Personalización</h2>

        <Menu
          align="left"
          className="ws-plain ws-theme-button"
          title="Cambiar de tema, duplicarlo, exportarlo…"
          label={
            <>
              <span className="ws-theme-kicker">Editando el tema</span>
              <strong>{listing.environment.name}</strong>
              <Icon name="chevron-down" size={14} />
            </>
          }
        >
          {(close) => (
            <>
              <p className="ws-menu-label">Tus temas</p>
              {(environments.length ? environments : [listing.environment]).map((environment) => (
                <MenuItem key={environment.id} close={close} onSelect={() => void switchEnvironment(environment.id)}>
                  <span className="ws-check">{environment.id === listing.environment.id && <Icon name="check" size={14} />}</span>
                  {environment.name}
                  {environment.isMain && <span className="ws-menu-note">principal</span>}
                </MenuItem>
              ))}
              <hr />
              <MenuItem close={close} onSelect={() => void createEnvironment()}>
                Duplicar como tema nuevo…
              </MenuItem>
              <MenuItem close={close} onSelect={() => void renameEnvironment()}>
                Renombrar…
              </MenuItem>
              <MenuItem close={close} onSelect={() => void exportAll()}>
                Exportar (archivo .json)
              </MenuItem>
              <MenuItem close={close} onSelect={() => importInput.current?.click()}>
                Importar a este tema…
              </MenuItem>
              {!listing.environment.isMain && (
                <MenuItem close={close} danger onSelect={() => void deleteEnvironment()}>
                  Borrar este tema…
                </MenuItem>
              )}
              <p className="ws-menu-hint">
                Cada tema es una copia completa (plantillas, estilos, scripts y apariencia): pruébalo sin tocar el foro y
                publica el que quieras.
              </p>
            </>
          )}
        </Menu>

        <button
          type="button"
          className={activePublication ? 'ws-plain ws-status live' : 'ws-plain ws-status'}
          title="Ver las publicaciones y volver a una anterior"
          onClick={() => setPanel(panel === 'publications' ? undefined : 'publications')}
        >
          <span className="ws-status-dot" aria-hidden="true" />
          {activePublication
            ? `En el foro: ${activePublication.environmentName ? `«${activePublication.environmentName}»` : 'publicación'} · ${formatDate(activePublication.createdAt)}`
            : 'El foro usa el aspecto de Goblins'}
        </button>

        <div className="ws-top-actions">
          <Menu
            label={
              <>
                {busy === 'preview' ? 'Preparando…' : busy === 'check' ? 'Comprobando…' : 'Vista previa'}
                <Icon name="chevron-down" size={14} />
              </>
            }
            className="secondary small ws-with-icon"
            title="Ver el tema antes de publicarlo (solo lo ves tú)"
          >
            {(close) => (
              <>
                <MenuItem close={close} onSelect={() => void check('admin')}>
                  Abrir la vista previa
                  <span className="ws-menu-note">como administrador</span>
                </MenuItem>
                <MenuItem close={close} onSelect={() => void check('miembro')}>
                  Abrir la vista previa
                  <span className="ws-menu-note">como un miembro normal</span>
                </MenuItem>
                <hr />
                <MenuItem close={close} onSelect={() => void check(false)}>
                  Solo comprobar si hay errores
                </MenuItem>
                <p className="ws-menu-hint">Se abre en otra pestaña con lo guardado de «{listing.environment.name}». Nadie más lo ve.</p>
              </>
            )}
          </Menu>
          {canPublish ? (
            <button type="button" className="small" disabled={Boolean(busy)} onClick={() => void publish()} title={`Publicar «${listing.environment.name}» en el foro`}>
              {busy === 'publish' ? 'Publicando…' : 'Publicar'}
            </button>
          ) : (
            <span className="ws-muted" title="Publicar es otro permiso («Publicar la personalización»)">
              Sin permiso para publicar
            </span>
          )}
          <button
            type="button"
            className={panel === 'help' ? 'ws-plain ws-icon-button pressed' : 'ws-plain ws-icon-button'}
            title="Cómo funciona y qué hace cada archivo"
            aria-label="Ayuda"
            aria-pressed={panel === 'help'}
            onClick={() => setPanel(panel === 'help' ? undefined : 'help')}
          >
            <Icon name="info" size={18} />
          </button>
        </div>
      </header>
      <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={(e) => void importFile(e)} />

      {problems.length > 0 && (
        <div className="ws-problems" role="alert">
          <strong>No se puede publicar todavía:</strong>
          <ul>
            {problems.map((problem, index) => (
              <li key={index}>
                <button type="button" className="link-button" onClick={() => openPath(problem.file)}>
                  {problem.file}
                  {problem.line ? `:${problem.line}` : ''}
                </button>{' '}
                {problem.message}
              </li>
            ))}
          </ul>
          <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setProblems([])}>
            <Icon name="x" size={16} />
          </button>
        </div>
      )}

      {/* ---------- Cuerpo: archivos · editor · panel lateral ---------- */}
      <div className={explorerHidden ? 'ws-body no-explorer' : 'ws-body'}>
        {explorerHidden ? (
          <button type="button" className="ws-plain ws-rail" title="Mostrar los archivos" onClick={() => setExplorerHidden(false)}>
            <Icon name="chevron-right" size={16} />
            <span>Archivos</span>
          </button>
        ) : (
          explorer
        )}

        <section className="ws-editor" aria-label="Editor">
          {tabs.length > 0 && (
            <div className="ws-tabs" role="tablist" aria-label="Archivos abiertos">
              {tabs.map((tab) => (
                <span key={tab.file.id} className={tab.file.id === activeId ? 'ws-tab active' : 'ws-tab'}>
                  <button
                    type="button"
                    className="ws-plain"
                    role="tab"
                    aria-selected={tab.file.id === activeId}
                    title={tab.file.path}
                    onClick={() => {
                      setActiveId(tab.file.id);
                      setShowHistory(false);
                    }}
                  >
                    {labelFor(tab.file.path)}
                    {isDirty(tab) && <span className="ws-dot" aria-label="sin guardar" />}
                  </button>
                  <button type="button" className="ws-plain ws-tab-close" aria-label={`Cerrar ${fileName(tab.file.path)}`} onClick={() => closeTab(tab.file.id)}>
                    <Icon name="x" size={13} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {!active ? (
            <Welcome files={listing.files} onOpen={openPath} environment={listing.environment.name} />
          ) : (
            <>
              <div className="ws-toolbar">
                <div className="ws-file-info">
                  <strong>{labelFor(active.file.path)}</strong>
                  <code>{active.file.path}</code>
                  <span className="ws-muted">
                    v{active.file.version} · {formatDate(active.file.updatedAt)}
                    {active.file.updatedByName ? ` · ${active.file.updatedByName}` : ''}
                  </span>
                </div>
                <div className="ws-toolbar-actions">
                  {active.file.path === 'config/theme.json' && !showHistory && (
                    <button type="button" className="secondary small" onClick={() => setThemeVisual(!themeVisual)}>
                      {themeVisual ? 'Ver el código' : 'Editor visual'}
                    </button>
                  )}
                  {!showHistory && !(active.file.path === 'config/theme.json' && themeVisual) && (
                    <button
                      type="button"
                      className={showVariables ? 'small' : 'secondary small'}
                      aria-pressed={showVariables}
                      onClick={() => setShowVariables(!showVariables)}
                      title="Variables y fragmentos para las plantillas"
                    >
                      Variables
                    </button>
                  )}
                  {listing.originals.includes(active.file.path) && (
                    <button type="button" className="secondary small" onClick={() => void resetToOriginal(active)}>
                      Volver a la original
                    </button>
                  )}
                  <button type="button" className={showHistory ? 'small' : 'secondary small'} aria-pressed={showHistory} onClick={() => setShowHistory(!showHistory)}>
                    Historial
                  </button>
                  <button type="button" className="small" disabled={!isDirty(active) || saving} onClick={() => void save()}>
                    {saving ? 'Guardando…' : isDirty(active) ? 'Guardar' : 'Guardado'}
                  </button>
                </div>
              </div>
              {active.file.problems.length > 0 && (
                <ul className="ws-file-problems">
                  {active.file.problems.map((problem, index) => (
                    <li key={index}>
                      {problem.line ? `Línea ${problem.line}: ` : ''}
                      {problem.message}
                    </li>
                  ))}
                </ul>
              )}
              <div className="ws-editor-body">
                {showHistory ? (
                  <div className="ws-scroll">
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
                  </div>
                ) : active.file.path === 'config/theme.json' && themeVisual ? (
                  <div className="ws-scroll">
                    <AppearanceEditor
                      value={active.draft}
                      onChange={(content) =>
                        setTabs((current) => current.map((t) => (t.file.id === active.file.id ? { ...t, draft: content } : t)))
                      }
                    />
                  </div>
                ) : (
                  <div className={showVariables ? 'ws-code with-variables' : 'ws-code'}>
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
                        customIcons={listing.files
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
              </div>
            </>
          )}
        </section>

        {panel && (
          <aside className="ws-side" aria-label={panel === 'help' ? 'Ayuda' : 'Publicaciones'}>
            <div className="ws-side-head">
              <strong>{panel === 'help' ? 'Cómo funciona' : 'Publicaciones'}</strong>
              <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setPanel(undefined)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="ws-side-body">
              {panel === 'help' ? (
                <Help />
              ) : (
                <Publications
                  publications={publications}
                  canPublish={canPublish}
                  onActivate={(p) => void activatePublication(p)}
                  onUnpublish={() => void unpublish()}
                />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ---------- Barra de estado ---------- */}
      <footer className="ws-statusbar">
        <label className="inline-check">
          <input type="checkbox" checked={autosave} onChange={(e) => toggleAutosave(e.target.checked)} /> Guardar automáticamente
        </label>
        <span className="ws-only-wide">Ctrl+S guarda · Ctrl+F busca · Ctrl+H reemplaza · Ctrl+Espacio sugiere</span>
        <span className="ws-statusbar-end">
          {listing.usage.files}/{listing.limits.maxFiles} archivos · {Math.round(listing.usage.chars / 1000)} de{' '}
          {listing.limits.maxTotalChars / 1000} mil caracteres
        </span>
      </footer>

      {/* ---------- Avisos flotantes ---------- */}
      {(error || notice) && (
        <div className="ws-toasts" aria-live="polite">
          {error && (
            <div className="ws-toast error-toast" role="alert">
              <span>{error}</span>
              <button type="button" className="ws-plain ws-icon-button" aria-label="Cerrar" onClick={() => setError(undefined)}>
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
          {notice && <div className="ws-toast">{notice}</div>}
        </div>
      )}
    </div>
  );
}

/** Lo que se ve sin ningún archivo abierto: los pasos y accesos directos a lo más habitual. */
function Welcome({ files, onOpen, environment }: { files: CustomizationFileSummary[]; onOpen: (path: string) => void; environment: string }) {
  const shortcuts: { path: string; title: string; text: string }[] = [
    { path: 'config/theme.json', title: 'Colores y tipografías', text: 'Editor visual: colores, letras, redondeos, fondo y librería CSS.' },
    { path: 'styles/custom.css', title: 'Tu CSS', text: 'Cambia solo lo que quieras; va detrás de todo lo demás.' },
    { path: 'templates/portada.html', title: 'Portada', text: 'La página de inicio del foro, entera.' },
    { path: 'templates/tema.html', title: 'Página de un tema', text: 'Cómo se ve un tema con sus mensajes.' },
    { path: 'templates/barra_lateral.html', title: 'Barra lateral', text: 'Marca, cuenta y menú de enlaces.' },
    { path: 'templates/header.html', title: 'Cabecera', text: 'HTML que va encima de todas las páginas.' },
  ];
  const available = shortcuts.filter((shortcut) => files.some((file) => file.path === shortcut.path));
  return (
    <div className="ws-scroll ws-welcome">
      <h3>Estás editando «{environment}»</h3>
      <ol className="ws-steps">
        <li>
          <strong>Edita y guarda</strong>
          <span>Elige un archivo a la izquierda. Guardar no cambia el foro todavía.</span>
        </li>
        <li>
          <strong>Mira la vista previa</strong>
          <span>Arriba, «Vista previa»: lo ves solo tú, en otra pestaña.</span>
        </li>
        <li>
          <strong>Publica</strong>
          <span>Cuando te guste, «Publicar» lo pone en el foro. Puedes volver atrás.</span>
        </li>
      </ol>
      {available.length > 0 && (
        <>
          <p className="ws-group-title">Por dónde empezar</p>
          <div className="ws-shortcuts">
            {available.map((shortcut) => (
              <button key={shortcut.path} type="button" className="ws-plain ws-shortcut" onClick={() => onOpen(shortcut.path)}>
                <strong>{shortcut.title}</strong>
                <span>{shortcut.text}</span>
                <code>{shortcut.path}</code>
              </button>
            ))}
          </div>
        </>
      )}
      <p className="ws-muted">Nada de esto se aplica a Administración. El botón (i) de arriba explica qué hace cada archivo.</p>
    </div>
  );
}

/** Publicaciones anteriores: cuál está en el foro y volver a otra o quitarla. */
function Publications({
  publications,
  canPublish,
  onActivate,
  onUnpublish,
}: {
  publications: CustomizationPublication[] | undefined;
  canPublish: boolean;
  onActivate: (publication: CustomizationPublication) => void;
  onUnpublish: () => void;
}) {
  if (!publications) return <p className="notice">Cargando…</p>;
  if (publications.length === 0) return <p className="ws-muted">Aún no has publicado nada: el foro usa el aspecto de Goblins.</p>;
  return (
    <ul className="ws-publications">
      {publications.map((p) => (
        <li key={p.id} className={p.isActive ? 'active' : undefined}>
          <div>
            <strong>{p.environmentName ? `«${p.environmentName}»` : 'Tema borrado'}</strong>
            {p.isActive && <span className="ws-badge">en el foro</span>}
          </div>
          <span className="ws-muted">
            {formatDate(p.createdAt)}
            {p.createdByName ? ` · ${p.createdByName}` : ''} · librería {p.library} · {p.cssSize} car. de CSS
          </span>
          {canPublish && (
            <button type="button" className="secondary small" onClick={() => (p.isActive ? onUnpublish() : onActivate(p))}>
              {p.isActive ? 'Quitar del foro' : 'Volver a esta'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Ayuda: cómo funciona y qué hace cada archivo. */
function Help() {
  return (
    <div className="ws-help">
      <p>
        Lo que guardas aquí no se ve en el foro hasta que pulsas <strong>Publicar</strong>; con <strong>Vista previa</strong> lo
        ves antes solo tú. Nada de esto se aplica a Administración.
      </p>
      <p>
        <strong>Temas</strong>: cada uno es una copia completa. Crea uno nuevo desde el menú del tema (arriba a la izquierda) para
        probar sin miedo; publica el que quieras y vuelve a uno anterior desde «Publicaciones».
      </p>
      <h4>Qué hace cada archivo</h4>
      <ul>
        <li>
          <code>config/theme.json</code> es la <strong>apariencia</strong>: se abre en un editor visual (colores, tipografías,
          redondeos, sombras, fondo y móvil) y con «Ver el código» ves el JSON. También elige la librería CSS (tailwind, bootstrap,
          bulma, foundation, uikit, pure, milligram, skeleton, pico, spectre o ninguna). Con <code>{'"cssBase": false'}</code> las
          páginas del foro dejan de llevar el CSS de Goblins y todo el aspecto es tuyo.
        </li>
        <li>
          <code>styles/main.scss</code> se compila a CSS (puede traer otros con <code>@use</code>); los <code>.css</code> de styles/
          van detrás, <code>custom.css</code> el último. En la carpeta Estilos puedes ver o copiar el CSS base.
        </li>
        <li>
          <strong>Plantillas · Páginas del foro</strong> (<code>portada</code>, <code>foro</code>, <code>tema</code>,{' '}
          <code>mensaje</code>, <code>perfil</code>…) son las páginas enteras, ya hechas con el diseño actual: cambia, mueve o quita
          lo que quieras (también los <code>{'{{ componentes.… }}'}</code>). «Volver a la original» las recupera. Si una falla, el
          foro usa el diseño de Goblins.
        </li>
        <li>
          <strong>Plantillas · Marco</strong>: <code>barra_lateral.html</code> es la barra lateral entera; <code>header</code>,{' '}
          <code>footer</code>, <code>home</code> (encima de la portada) y <code>sidebar</code> (extra de la barra) son zonas HTML.
          Los comentarios no se publican.
        </li>
        <li>
          <code>login.html</code> y <code>registro.html</code> las ve quien aún no ha entrado: llevan tu CSS y tus variables, pero{' '}
          <strong>nunca tu JavaScript</strong>, y se les quitan scripts, formularios y atributos <code>on…</code>.
        </li>
        <li>
          <code>templates/componentes/nombre.html</code> son piezas reutilizables: <code>{'{% incluir "nombre" titulo: "…" %}'}</code>.{' '}
          <code>templates/layouts/nombre.html</code> son marcos con huecos <code>{'{% bloque contenido %}…{% finbloque %}'}</code>{' '}
          que se usan con <code>{'{% extender "nombre" %}'}</code>.
        </li>
        <li>
          Las plantillas usan variables: <code>{'{{ comunidad.nombre }}'}</code>, <code>{'{% si usuario.es_admin %}…{% finsi %}'}</code>,{' '}
          <code>{'{% para tema en ultimos_temas %}…{% finpara %}'}</code>. El botón «Variables» del editor las explica y las inserta.
        </li>
        <li>
          <code>scripts/*.js</code> corren <strong>aislados</strong> y hablan con el foro con <code>goblins</code>:{' '}
          <code>goblins.zona("dado", "&lt;b&gt;6&lt;/b&gt;")</code> rellena los <code>{'<div data-goblins-zona="dado">'}</code>,{' '}
          <code>{'goblins.on("accion", …)'}</code> responde a clics en <code>data-goblins-accion</code>, y también{' '}
          <code>goblins.css(…)</code>, <code>goblins.clase(…)</code>, <code>{'goblins.on("navegacion", …)'}</code>,{' '}
          <code>goblins.pagina.ruta</code> y <code>goblins.usuario</code>.
        </li>
        <li>
          <code>scripts/confianza/*.js</code> se ejecutan <strong>en la página</strong> (el evento <code>goblins:navegacion</code>{' '}
          avisa de cada cambio), pero nunca en privados, avisos, perfiles, cuenta, personajes ni Administración.
        </li>
        <li>
          <code>pages/nombre.html</code> o <code>.md</code> se abre en <code>/p/nombre</code>; el título sale del primer encabezado.
        </li>
        <li>
          <code>icons/nombre.svg</code> son iconos propios: <code>{'{{ "nombre" | icono }}'}</code> (o con tamaño,{' '}
          <code>{'{{ "dados" | icono: 24 }}'}</code>). Sin subir nada tienes los de Lucide, también en español (dados, espadas,
          corona…).
        </li>
      </ul>
    </div>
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

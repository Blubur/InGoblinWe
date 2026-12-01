import { Script } from 'node:vm';
import { z } from 'zod';
import { checkTemplate, MAX_PARTS, PART_NAME, partFile, RESERVED_NAMES, templateReferences, VARIABLE_NAME } from './templates';
import { PAGE_TEMPLATES } from './page-templates';
import { ICON_NAME, iconReferences, isBuiltInIcon, MAX_ICON_CHARS, MAX_ICONS } from './icons';

/**
 * Compilación de la personalización de una comunidad (Fase 5, tanda 2). Trabaja solo con los
 * archivos que se le pasan (nunca con el disco del servidor) y no ejecuta nada:
 * - config/theme.json: se valida (librería CSS elegida y "cssBase": false para quitar el CSS de
 *   Goblins de las páginas del foro).
 * - styles/main.scss: se compila a CSS con Dart Sass; @use/@import solo encuentran archivos de
 *   styles/ de la propia comunidad.
 * - styles/**.css: se añaden detrás, por orden alfabético y custom.css al final.
 * - scripts/**.js: se comprueba la sintaxis (sin ejecutarlos) y se guardan por separado, para que
 *   la web los cargue cada uno en su <script> (un error en uno no para a los demás).
 * - templates/{header,footer,home,sidebar}.html: zonas HTML que la web pinta alrededor del foro
 *   (sin los comentarios <!-- -->), y templates/{portada,foro}.html: plantillas de página
 *   completas (ver page-templates.ts), que se guardan con las zonas.
 * - templates/componentes/<nombre>.html y templates/layouts/<nombre>.html: piezas reutilizables
 *   ({% incluir "nombre" %}, {% extender "nombre" %}); viajan con las zonas como componentes/<nombre>
 *   y layouts/<nombre>. Al publicar se comprueba que existen y que no se incluyen en círculo.
 * - icons/<nombre>.svg: iconos propios ({{ "nombre" | icono }}), saneados; viajan con las zonas como
 *   iconos/<nombre>. Se comprueba que cada icono que usan las plantillas existe (propio o de Lucide).
 * - pages/**.html y pages/**.md: páginas propias en /p/<nombre> (el Markdown se convierte a HTML).
 * - config/variables.json: variables propias ({ "nombre": "texto o HTML" }).
 * Las zonas y las páginas son plantillas (Liquid en español, ver templates.ts): aquí se comprueba
 * su sintaxis; la web las pinta con los datos de quien mira.
 */

export const MAX_VARIABLES = 100;
export type CustomVariables = Record<string, string | number | boolean>;

/** Zonas HTML: archivo de templates/ → dónde se muestra. */
export const ZONES = ['header', 'footer', 'home', 'sidebar'] as const;
export type Zone = (typeof ZONES)[number];

export const MAX_ZONES_CHARS = 900_000;
export const MAX_PAGES_CHARS = 2_900_000;

export interface CompiledPage {
  title: string;
  html: string;
}

/** Librerías CSS que se pueden elegir en config/theme.json (la web sirve sus archivos). */
export const CSS_LIBRARIES = [
  'ninguna',
  'tailwind',
  'bootstrap',
  'bulma',
  'foundation',
  'uikit',
  'pure',
  'milligram',
  'skeleton',
  'pico',
  'spectre',
] as const;
export type CssLibrary = (typeof CSS_LIBRARIES)[number];

export const MAX_CSS_CHARS = 2_000_000;
export const MAX_JS_CHARS = 1_000_000;

/** Un color CSS: #rgb, #rrggbb(aa), rgb()/hsl() sencillos o un nombre (crimson, white…). */
const cssColor = z
  .string()
  .trim()
  .regex(/^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)|[a-zA-Z]{3,20})$/, 'Color no válido: usa #rrggbb, rgb(…), hsl(…) o un nombre');

/** Tipografías que se pueden elegir sin escribir CSS (DM Sans y Lora ya las carga Goblins). */
export const THEME_FONTS: Record<string, string> = {
  'dm-sans': "var(--font-body, 'DM Sans'), ui-sans-serif, system-ui, sans-serif",
  lora: "var(--font-display, Lora), Georgia, 'Times New Roman', serif",
  sistema: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  redondeada: "ui-rounded, 'Nunito', 'Quicksand', system-ui, sans-serif",
  mono: "ui-monospace, 'Cascadia Code', 'Fira Code', Menlo, monospace",
};

/** Una tipografía de la lista o el nombre de una familia que cargues tú (@font-face o @import en tu CSS). */
const themeFont = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9 '_-]{1,60}$/, 'Tipografía no válida: usa una de la lista o el nombre de una familia');

const px = (min: number, max: number, what: string) =>
  z.number({ message: `${what}: debe ser un número` }).min(min, `${what}: como mínimo ${min}`).max(max, `${what}: como mucho ${max}`);

/** Colores del tema → variables del CSS base de Goblins. */
const COLOR_VARIABLES = {
  principal: '--moss',
  principal_oscuro: '--moss-d',
  fondo: '--bg',
  texto: '--ink',
  texto_suave: '--ink-soft',
  panel: '--sage',
  borde: '--sage-line',
  acento: '--card',
  boton: '--button-bg',
  texto_boton: '--button-text',
  exito: '--ok',
  error: '--fail',
} as const;

const themeSchema = z
  .object({
    library: z
      .enum(CSS_LIBRARIES, { message: `«library» debe ser una de: ${CSS_LIBRARIES.join(', ')}` })
      .default('ninguna'),
    cssBase: z.boolean({ message: '«cssBase» debe ser true (con el CSS de Goblins) o false (sin él)' }).default(true),
    // Apariencia sin escribir CSS (el editor visual del panel escribe esto).
    colores: z
      .object(Object.fromEntries(Object.keys(COLOR_VARIABLES).map((key) => [key, cssColor.optional()])) as Record<keyof typeof COLOR_VARIABLES, z.ZodOptional<typeof cssColor>>)
      .strict()
      .optional(),
    tipografia: z
      .object({ texto: themeFont.optional(), titulos: themeFont.optional(), tamano: px(12, 24, 'tipografia.tamano').optional() })
      .strict()
      .optional(),
    formas: z
      .object({ radio: px(0, 60, 'formas.radio').optional(), radio_pequeno: px(0, 40, 'formas.radio_pequeno').optional(), sombras: z.boolean().optional() })
      .strict()
      .optional(),
    fondo_decorado: z.boolean({ message: '«fondo_decorado» debe ser true o false' }).optional(),
    movil: z
      .object({ tamano: px(12, 24, 'movil.tamano').optional(), radio: px(0, 60, 'movil.radio').optional() })
      .strict()
      .optional(),
  })
  .passthrough();

type ThemeConfig = z.infer<typeof themeSchema>;

function fontStack(value: string): string {
  return THEME_FONTS[value] ?? `'${value}', ui-sans-serif, system-ui, sans-serif`;
}

/**
 * CSS de la apariencia de theme.json: variables del CSS base y unos pocos ajustes. Va antes del
 * CSS propio, que puede sobrescribirlo. Vacío si no hay nada que cambiar.
 */
export function appearanceCss(theme: Pick<ThemeConfig, 'colores' | 'tipografia' | 'formas' | 'fondo_decorado' | 'movil'>): string {
  const vars: string[] = [];
  for (const [key, variable] of Object.entries(COLOR_VARIABLES)) {
    const value = theme.colores?.[key as keyof typeof COLOR_VARIABLES];
    if (value) vars.push(`  ${variable}: ${value};`);
  }
  if (theme.colores?.principal) vars.push(`  --ring: color-mix(in srgb, ${theme.colores.principal} 28%, transparent);`);
  if (theme.tipografia?.texto) vars.push(`  --font: ${fontStack(theme.tipografia.texto)};`);
  if (theme.tipografia?.titulos) vars.push(`  --font-head: ${fontStack(theme.tipografia.titulos)};`);
  if (theme.formas?.radio !== undefined) vars.push(`  --radius: ${theme.formas.radio}px;`);
  if (theme.formas?.radio_pequeno !== undefined) vars.push(`  --radius-sm: ${theme.formas.radio_pequeno}px;`);
  if (theme.formas?.sombras === false) vars.push('  --shadow: none;');
  const blocks: string[] = [];
  if (vars.length) blocks.push(`:root {\n${vars.join('\n')}\n}`);
  const body: string[] = [];
  if (theme.tipografia?.tamano) body.push(`  font-size: ${theme.tipografia.tamano}px;`);
  if (theme.fondo_decorado === false) body.push('  background-image: none;');
  if (body.length) blocks.push(`body {\n${body.join('\n')}\n}`);
  if (theme.formas?.sombras === false) blocks.push('.card, .sidebar, .stat-card {\n  box-shadow: none;\n}');
  const mobile: string[] = [];
  if (theme.movil?.radio !== undefined) mobile.push(`  :root {\n    --radius: ${theme.movil.radio}px;\n  }`);
  if (theme.movil?.tamano) mobile.push(`  body {\n    font-size: ${theme.movil.tamano}px;\n  }`);
  if (mobile.length) blocks.push(`@media (max-width: 900px) {\n${mobile.join('\n')}\n}`);
  return blocks.length ? `/* config/theme.json (apariencia) */\n${blocks.join('\n\n')}` : '';
}

export interface CompileProblem {
  file: string;
  line?: number;
  message: string;
}

export interface CompiledScript {
  path: string;
  code: string;
}

export type CompileResult =
  | {
      ok: true;
      css: string;
      scripts: CompiledScript[];
      library: CssLibrary;
      /** Si las páginas del foro llevan el CSS base de Goblins. */
      baseCss: boolean;
      /** Zonas (header, footer, home, sidebar) y plantillas de página (portada, foro…). */
      zones: Record<string, string>;
      pages: Record<string, CompiledPage>;
      variables: CustomVariables;
    }
  | { ok: false; problems: CompileProblem[] };

interface SourceFile {
  path: string;
  content: string;
}

/** Orden de los .css y .js: alfabético, y el «custom» de la carpeta al final. */
function ordered(files: SourceFile[], last: string): SourceFile[] {
  return [...files].sort((a, b) => {
    if (a.path === last) return 1;
    if (b.path === last) return -1;
    return a.path.localeCompare(b.path);
  });
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

interface Theme {
  library: CssLibrary;
  baseCss: boolean;
  /** CSS de la apariencia (colores, tipografías, formas, móvil). */
  appearance: string;
}

const DEFAULT_THEME: Theme = { library: 'ninguna', baseCss: true, appearance: '' };

function checkTheme(files: Map<string, string>, problems: CompileProblem[]): Theme {
  const raw = files.get('config/theme.json');
  if (raw === undefined || raw.trim() === '') return DEFAULT_THEME;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const position = /position (\d+)/.exec(message);
    problems.push({ file: 'config/theme.json', line: position ? lineOf(raw, Number(position[1])) : undefined, message: `JSON no válido: ${message}` });
    return DEFAULT_THEME;
  }
  const parsed = themeSchema.safeParse(data);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
      problems.push({ file: 'config/theme.json', message: issue.code === 'unrecognized_keys' ? `${where}clave desconocida (${issue.keys.join(', ')})` : `${where}${issue.message}` });
    }
    return DEFAULT_THEME;
  }
  return { library: parsed.data.library, baseCss: parsed.data.cssBase, appearance: appearanceCss(parsed.data) };
}

function checkOtherJson(files: SourceFile[], problems: CompileProblem[]): void {
  for (const file of files) {
    if (!file.path.endsWith('.json') || file.path === 'config/theme.json' || file.content.trim() === '') continue;
    try {
      JSON.parse(file.content);
    } catch (error) {
      problems.push({ file: file.path, message: `JSON no válido: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
}

type SassModule = typeof import('sass');
let sassModule: Promise<SassModule> | undefined;
/** Dart Sass se carga solo cuando hace falta compilar. */
export function loadSass(): Promise<SassModule> {
  sassModule ??= import('sass');
  return sassModule;
}

const SCHEME = 'goblins:';

/** Busca un @use/@import entre los archivos de styles/ (con o sin «_», .scss o .css, o index). */
function resolveStyle(files: Map<string, string>, url: string, from: string | undefined): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith(SCHEME)) return null; // http:, sass:… no son nuestros.
  const bare = url.startsWith(SCHEME) ? url.slice(SCHEME.length) : url;
  const baseDir = bare.startsWith('styles/') ? '' : (from?.slice(0, from.lastIndexOf('/') + 1) ?? 'styles/');
  const parts: string[] = [];
  for (const part of `${baseDir}${bare}`.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  const target = parts.join('/');
  if (!target.startsWith('styles/')) return null;
  const dir = target.slice(0, target.lastIndexOf('/') + 1);
  const name = target.slice(target.lastIndexOf('/') + 1);
  const hasExtension = /\.(scss|css)$/.test(name);
  const candidates = hasExtension
    ? [target, `${dir}_${name}`]
    : [`${target}.scss`, `${dir}_${name}.scss`, `${target}.css`, `${target}/index.scss`, `${target}/_index.scss`];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

async function compileScss(files: Map<string, string>, problems: CompileProblem[]): Promise<string> {
  const entry = 'styles/main.scss';
  const source = files.get(entry);
  if (source === undefined || source.trim() === '') return '';
  let sass: SassModule;
  try {
    sass = await loadSass();
  } catch {
    problems.push({ file: entry, message: 'El compilador de SCSS no está disponible en el servidor.' });
    return '';
  }
  try {
    const result = sass.compileString(source, {
      url: new URL(`${SCHEME}${entry}`),
      syntax: 'scss',
      style: 'expanded',
      charset: false,
      importers: [
        {
          canonicalize(url: string, context: { containingUrl: URL | null }) {
            const from = context.containingUrl?.href.startsWith(SCHEME) ? context.containingUrl.href.slice(SCHEME.length) : undefined;
            const found = resolveStyle(files, url, from);
            return found ? new URL(`${SCHEME}${found}`) : null;
          },
          load(canonicalUrl: URL) {
            const path = canonicalUrl.href.slice(SCHEME.length);
            const contents = files.get(path);
            if (contents === undefined) return null;
            return { contents, syntax: path.endsWith('.css') ? ('css' as const) : ('scss' as const) };
          },
        },
      ],
    });
    return result.css;
  } catch (error) {
    const e = error as { sassMessage?: string; message?: string; span?: { url?: URL; start?: { line: number } } };
    const file = e.span?.url?.href.startsWith(SCHEME) ? e.span.url.href.slice(SCHEME.length) : entry;
    problems.push({
      file,
      line: e.span?.start ? e.span.start.line + 1 : undefined,
      message: e.sassMessage ?? e.message ?? String(error),
    });
    return '';
  }
}

function checkScripts(files: SourceFile[], problems: CompileProblem[]): CompiledScript[] {
  const scripts = ordered(
    files.filter((file) => file.path.startsWith('scripts/') && file.path.endsWith('.js') && file.content.trim() !== ''),
    'scripts/custom.js',
  );
  for (const script of scripts) {
    try {
      // Solo se analiza: new Script compila el código, no lo ejecuta.
      new Script(script.content, { filename: script.path });
    } catch (error) {
      const stack = error instanceof Error ? (error.stack ?? '') : '';
      const line = new RegExp(`${script.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(stack);
      problems.push({
        file: script.path,
        line: line ? Number(line[1]) : undefined,
        message: `Error de sintaxis: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return scripts.map((script) => ({ path: script.path, code: script.content }));
}

function checkVariables(files: Map<string, string>, problems: CompileProblem[]): CustomVariables {
  const file = 'config/variables.json';
  const raw = files.get(file);
  if (raw === undefined || raw.trim() === '') return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    problems.push({ file, message: `JSON no válido: ${error instanceof Error ? error.message : String(error)}` });
    return {};
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    problems.push({ file, message: 'Debe ser un objeto: { "nombre": "valor", … }' });
    return {};
  }
  const variables: CustomVariables = {};
  const entries = Object.entries(data as Record<string, unknown>);
  if (entries.length > MAX_VARIABLES) problems.push({ file, message: `Como mucho ${MAX_VARIABLES} variables` });
  for (const [name, value] of entries.slice(0, MAX_VARIABLES)) {
    if (!VARIABLE_NAME.test(name)) {
      problems.push({ file, message: `«${name}»: el nombre solo admite minúsculas, números y _ (y no puede empezar por número)` });
    } else if ((RESERVED_NAMES as readonly string[]).includes(name)) {
      problems.push({ file, message: `«${name}» es una variable de Goblins: elige otro nombre` });
    } else if (typeof value === 'string' ? value.length > 20_000 : typeof value !== 'number' && typeof value !== 'boolean') {
      problems.push({ file, message: `«${name}»: el valor debe ser un texto (hasta 20.000 caracteres), un número o verdadero/falso` });
    } else {
      variables[name] = value as string | number | boolean;
    }
  }
  return variables;
}

async function checkTemplates(
  zones: Record<string, string>,
  pages: Record<string, CompiledPage>,
  pageFiles: Map<string, string>,
  problems: CompileProblem[],
): Promise<void> {
  for (const [zone, html] of Object.entries(zones)) {
    const error = await checkTemplate(html ?? '');
    if (error) problems.push({ file: `templates/${zone}.html`, line: error.line, message: `Plantilla: ${error.message}` });
  }
  for (const [slug, page] of Object.entries(pages)) {
    const error = await checkTemplate(page.html);
    if (error) problems.push({ file: pageFiles.get(slug) ?? `pages/${slug}`, line: error.line, message: `Plantilla: ${error.message}` });
  }
}

function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').trim();
}

function collectZones(files: Map<string, string>, problems: CompileProblem[]): Record<string, string> {
  const zones: Record<string, string> = {};
  // Las plantillas de página (portada, foro…) viajan con las zonas: la web las busca por nombre.
  for (const zone of [...ZONES, ...PAGE_TEMPLATES]) {
    const html = withoutComments(files.get(`templates/${zone}.html`) ?? '');
    if (html) zones[zone] = html;
  }
  // Componentes y layouts (aunque estén vacíos: incluir uno vacío no es un error).
  let parts = 0;
  for (const [path, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const match = /^templates\/(componentes|layouts)\/(.+)\.html$/.exec(path);
    if (!match) continue;
    if (!PART_NAME.test(match[2]!)) {
      problems.push({ file: path, message: 'El nombre de un componente o layout solo admite minúsculas, números, - y _ (sin subcarpetas)' });
      continue;
    }
    if (++parts > MAX_PARTS) {
      problems.push({ file: path, message: `Como mucho ${MAX_PARTS} componentes y layouts` });
      break;
    }
    zones[`${match[1]}/${match[2]}`] = withoutComments(content);
  }
  return zones;
}

/** Iconos propios de icons/: saneados y con nombre válido (sin subcarpetas). */
async function collectIcons(files: Map<string, string>, problems: CompileProblem[]): Promise<Record<string, string>> {
  const icons: Record<string, string> = {};
  if (![...files.keys()].some((path) => path.startsWith('icons/'))) return icons;
  const { sanitizeSvg } = await import('./icon-svg');
  let count = 0;
  for (const [path, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.startsWith('icons/')) continue;
    const match = /^icons\/(.+)\.svg$/.exec(path);
    if (!match || !ICON_NAME.test(match[1]!)) {
      problems.push({ file: path, message: 'Los iconos van en icons/<nombre>.svg: minúsculas, números, - y _ (sin subcarpetas)' });
      continue;
    }
    if (++count > MAX_ICONS) {
      problems.push({ file: path, message: `Como mucho ${MAX_ICONS} iconos propios` });
      break;
    }
    if (content.length > MAX_ICON_CHARS) {
      problems.push({ file: path, message: `Un icono puede tener como mucho ${MAX_ICON_CHARS} caracteres` });
      continue;
    }
    const svg = sanitizeSvg(content);
    if (!svg) {
      problems.push({ file: path, message: 'No es un SVG (debe empezar por <svg …>) o no queda nada de dibujo al limpiarlo' });
      continue;
    }
    icons[`iconos/${match[1]}`] = svg;
  }
  return icons;
}

/** Cada {{ "nombre" | icono }} de las plantillas debe ser un icono propio o de Lucide. */
function checkIconReferences(
  zones: Record<string, string>,
  pages: Record<string, CompiledPage>,
  pageFiles: Map<string, string>,
  problems: CompileProblem[],
): void {
  const sources: [string, string][] = [
    ...Object.entries(zones)
      .filter(([zone]) => !zone.startsWith('iconos/'))
      .map(([zone, html]): [string, string] => [partFile(zone), html]),
    ...Object.entries(pages).map(([slug, page]): [string, string] => [pageFiles.get(slug) ?? `pages/${slug}`, page.html]),
  ];
  for (const [file, source] of sources) {
    for (const { name, line } of iconReferences(source)) {
      if (!isBuiltInIcon(name) && !(`iconos/${name}` in zones)) {
        problems.push({ file, line, message: `Plantilla: el icono «${name}» no existe (súbelo a icons/${name}.svg o usa uno de Lucide)` });
      }
    }
  }
}

/**
 * Comprueba los incluir/extender de todas las plantillas: el componente o layout existe, el nombre va
 * entre comillas y ninguno acaba incluyéndose a sí mismo (colgaría la página).
 */
function checkParts(
  zones: Record<string, string>,
  pages: Record<string, CompiledPage>,
  pageFiles: Map<string, string>,
  problems: CompileProblem[],
): void {
  const sources: [file: string, key: string | undefined, source: string][] = [
    ...Object.entries(zones).map(([zone, html]): [string, string | undefined, string] => [partFile(zone), zone.includes('/') ? zone : undefined, html]),
    ...Object.entries(pages).map(([slug, page]): [string, undefined, string] => [pageFiles.get(slug) ?? `pages/${slug}`, undefined, page.html]),
  ];
  const graph = new Map<string, string[]>();
  for (const [file, key, source] of sources) {
    const edges: string[] = [];
    for (const reference of templateReferences(source)) {
      if (reference.dynamic) {
        problems.push({ file, line: reference.line, message: `Plantilla: en «${reference.label}» el nombre va entre comillas` });
      } else if (!/^(componentes|layouts)\//.test(reference.key) || !(reference.key in zones)) {
        problems.push({ file, line: reference.line, message: `Plantilla: «${reference.label}» no existe (crea ${partFile(reference.key)})` });
      } else {
        edges.push(reference.key);
      }
    }
    if (key) graph.set(key, edges);
  }
  // Círculos entre componentes y layouts (a incluye b, b incluye a…): se avisa una vez por círculo.
  const done = new Set<string>();
  const visit = (key: string, path: string[]): void => {
    if (done.has(key)) return;
    const loop = path.indexOf(key);
    if (loop >= 0) {
      const cycle = [...path.slice(loop), key];
      problems.push({ file: partFile(cycle[0]!), message: `Plantilla: se incluye a sí misma en círculo (${cycle.join(' → ')})` });
      for (const member of cycle) done.add(member);
      return;
    }
    for (const next of graph.get(key) ?? []) visit(next, [...path, key]);
    done.add(key);
  };
  for (const key of graph.keys()) visit(key, []);
}

type MarkedModule = typeof import('marked');
let markedModule: Promise<MarkedModule> | undefined;
/** El conversor de Markdown se carga solo cuando hay páginas .md. */
export function loadMarked(): Promise<MarkedModule> {
  markedModule ??= import('marked');
  return markedModule;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/** Título de una página: su primer <h1> o <h2>, o el nombre del archivo. */
function pageTitle(html: string, slug: string): string {
  const heading = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i.exec(html);
  const text = heading ? stripTags(heading[1]!) : '';
  const fallback = slug.slice(slug.lastIndexOf('/') + 1).replace(/[-_]+/g, ' ');
  return (text || fallback.charAt(0).toUpperCase() + fallback.slice(1)).slice(0, 200);
}

const SLUG_PATTERN = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;

async function collectPages(
  sources: SourceFile[],
  problems: CompileProblem[],
  origin = new Map<string, string>(),
): Promise<Record<string, CompiledPage>> {
  const pages: Record<string, CompiledPage> = {};
  for (const file of sources) {
    const match = /^pages\/(.+)\.(html|md)$/.exec(file.path);
    if (!match || file.content.trim() === '') continue;
    const slug = match[1]!.toLowerCase();
    if (!SLUG_PATTERN.test(slug)) {
      problems.push({ file: file.path, message: 'El nombre de una página solo admite letras, números, - y _ (sin puntos), para poder abrirla en /p/<nombre>' });
      continue;
    }
    if (origin.has(slug)) {
      problems.push({ file: file.path, message: `Ya hay otra página con el mismo nombre: ${origin.get(slug)}` });
      continue;
    }
    origin.set(slug, file.path);
    let html: string;
    if (match[2] === 'md') {
      try {
        const { marked } = await loadMarked();
        // Las etiquetas de plantilla se apartan antes de convertir (Markdown cambiaría sus comillas).
        const kept: string[] = [];
        const protectedSource = file.content.replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, (tag) => {
          kept.push(tag);
          return `GOBLINSTAG${kept.length - 1}GOBLINSTAG`;
        });
        html = (await marked.parse(protectedSource, { gfm: true })).replace(/GOBLINSTAG(\d+)GOBLINSTAG/g, (_, index: string) => kept[Number(index)]!);
      } catch (error) {
        problems.push({
          file: file.path,
          message:
            error instanceof Error && /Cannot find module/.test(error.message)
              ? 'El conversor de Markdown no está disponible en el servidor.'
              : `No se pudo convertir el Markdown: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
    } else {
      html = withoutComments(file.content);
    }
    pages[slug] = { title: pageTitle(html, slug), html };
  }
  return pages;
}

export async function compileCustomization(sources: SourceFile[]): Promise<CompileResult> {
  const problems: CompileProblem[] = [];
  const files = new Map(sources.map((file) => [file.path, file.content]));

  const { library, baseCss, appearance } = checkTheme(files, problems);
  checkOtherJson(sources, problems);
  const scssCss = await compileScss(files, problems);
  const plainCss = ordered(
    sources.filter((file) => file.path.startsWith('styles/') && file.path.endsWith('.css') && file.content.trim() !== ''),
    'styles/custom.css',
  )
    .map((file) => `/* ${file.path} */\n${file.content}`)
    .join('\n\n');
  const css = [appearance, scssCss && `/* styles/main.scss */\n${scssCss}`, plainCss].filter(Boolean).join('\n\n');
  const scripts = checkScripts(sources, problems);
  const zones = collectZones(files, problems);
  const pageFiles = new Map<string, string>();
  const pages = await collectPages(sources, problems, pageFiles);
  const variables = checkVariables(files, problems);
  await checkTemplates(zones, pages, pageFiles, problems);
  Object.assign(zones, await collectIcons(files, problems));
  checkParts(zones, pages, pageFiles, problems);
  checkIconReferences(zones, pages, pageFiles, problems);

  if (css.length > MAX_CSS_CHARS) problems.push({ file: 'styles/', message: `El CSS resultante pasa de ${MAX_CSS_CHARS} caracteres` });
  const jsChars = scripts.reduce((sum, script) => sum + script.code.length, 0);
  if (jsChars > MAX_JS_CHARS) problems.push({ file: 'scripts/', message: `El JavaScript pasa de ${MAX_JS_CHARS} caracteres` });

  const zoneChars = Object.values(zones).reduce((sum, html) => sum + (html?.length ?? 0), 0);
  if (zoneChars > MAX_ZONES_CHARS) problems.push({ file: 'templates/', message: `Las zonas pasan de ${MAX_ZONES_CHARS} caracteres` });
  const pageChars = Object.values(pages).reduce((sum, page) => sum + page.html.length + page.title.length, 0);
  if (pageChars > MAX_PAGES_CHARS) problems.push({ file: 'pages/', message: `Las páginas pasan de ${MAX_PAGES_CHARS} caracteres` });

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, css, scripts, library, baseCss, zones, pages, variables };
}

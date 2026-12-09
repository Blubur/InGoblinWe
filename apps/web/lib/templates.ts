/**
 * Plantillas de la personalización (Fase 6): Liquid con etiquetas y filtros en español.
 *
 * MANTENER IGUAL QUE apps/api/src/customization/templates.ts en la traducción de etiquetas, los
 * nombres de filtros y los nombres reservados (la API valida al publicar con la misma sintaxis).
 * Aquí, además, se implementan los filtros y se pintan las plantillas en el navegador.
 */
import { Liquid } from 'liquidjs';
import { lucideName, lucideSvg } from './icons';

const TAG = /\{%(-?)([\s\S]*?)(-?)%\}/g;

const KEYWORDS: [RegExp, string][] = [
  [/^sinosi\s+/, 'elsif '],
  [/^si\s+/, 'if '],
  [/^sino$/, 'else'],
  [/^finsi$/, 'endif'],
  [/^a_menos_que\s+/, 'unless '],
  [/^fin_a_menos_que$/, 'endunless'],
  [/^para\s+([A-Za-z_][\w]*)\s+en\s+/, 'for $1 in '],
  [/^finpara$/, 'endfor'],
  [/^asignar\s+/, 'assign '],
  [/^capturar\s+/, 'capture '],
  [/^fincapturar$/, 'endcapture'],
  [/^comentario$/, 'comment'],
  [/^fincomentario$/, 'endcomment'],
  [/^salir$/, 'break'],
  [/^continuar$/, 'continue'],
];

/** Palabras de las condiciones y de los bucles (fuera de las comillas). */
const WORDS: [RegExp, string][] = [
  [/\by\b/g, 'and'],
  [/\bo\b/g, 'or'],
  [/\bcontiene\b/g, 'contains'],
  [/\blimite:/g, 'limit:'],
  [/\bdesde:/g, 'offset:'],
  [/\binvertido\b/g, 'reversed'],
  [/\bverdadero\b/g, 'true'],
  [/\bfalso\b/g, 'false'],
  [/\bnulo\b/g, 'nil'],
  [/\bvacio\b/g, 'empty'],
];

function translateWords(expression: string): string {
  return expression
    .split(/("[^"]*"|'[^']*')/)
    .map((part, index) => (index % 2 === 1 ? part : WORDS.reduce((text, [pattern, word]) => text.replace(pattern, word), part)))
    .join('');
}

/**
 * Componentes y layouts (Fase 6, tanda 3). Se guardan en templates/componentes/<nombre>.html y
 * templates/layouts/<nombre>.html; en el motor se llaman «componentes/<nombre>» y «layouts/<nombre>».
 *   {% incluir "tarjeta" titulo: tema.titulo, destacado: verdadero %}  → include (ve también las
 *     variables de la página)
 *   {% extender "base" %}  → layout; la página rellena los {% bloque nombre %}…{% finbloque %} del layout
 */
export const PART_NAME = /^[a-z0-9_-]{1,50}$/;
export const PART_FOLDERS = { componente: 'componentes', layout: 'layouts' } as const;
export const MAX_PARTS = 100;

const INCLUDE_TAG = /^incluir\s+(["'])([^"']*)\1\s*,?\s*([\s\S]*)$/;
const EXTEND_TAG = /^extender\s+(["'])([^"']*)\1$/;
const BLOCK_TAG = /^bloque\s+([A-Za-z_]\w*)$/;

/** verdadero/falso/nulo en los parámetros de incluir (no y/o: podrían ser nombres de parámetro). */
function translateValues(expression: string): string {
  return expression
    .split(/("[^"]*"|'[^']*')/)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/\bverdadero\b/g, 'true').replace(/\bfalso\b/g, 'false').replace(/\bnulo\b/g, 'nil'),
    )
    .join('');
}

function translatePartTag(body: string): string | undefined {
  let match = INCLUDE_TAG.exec(body);
  if (match) return `include "componentes/${match[2]}"${match[3] ? `, ${translateValues(match[3])}` : ''}`;
  match = EXTEND_TAG.exec(body);
  if (match) return `layout "layouts/${match[2]}"`;
  match = BLOCK_TAG.exec(body);
  if (match) return `block ${match[1]}`;
  if (body === 'finbloque') return 'endblock';
  return undefined;
}

export interface PartReference {
  /** Clave en el motor: componentes/<nombre> o layouts/<nombre> (o lo escrito, si es en inglés). */
  key: string;
  /** Cómo se escribió, para los mensajes: «incluir "tarjeta"». */
  label: string;
  line: number;
  /** El nombre no va entre comillas (no se puede comprobar al publicar). */
  dynamic?: boolean;
}

/** Componentes y layouts que usa una plantilla, con su línea (para comprobarlos al publicar). */
export function templateReferences(template: string): PartReference[] {
  const references: PartReference[] = [];
  // Lo de dentro de los comentarios (y de raw) no cuenta; se blanquea conservando los saltos de línea.
  const source = template.replace(
    /\{%-?\s*(comentario|comment|raw)\s*-?%\}[\s\S]*?\{%-?\s*(fincomentario|endcomment|endraw)\s*-?%\}/g,
    (block) => block.replace(/[^\n]/g, ' '),
  );
  const pattern = /\{%-?\s*(incluir|extender|include|render|layout)\s+(?:(["'])([^"']*)\2|(\S+))/g;
  for (const match of source.matchAll(pattern)) {
    const [, tag, , quoted, bare] = match;
    const line = source.slice(0, match.index).split('\n').length;
    if (quoted === undefined) {
      if (tag === 'layout' && bare === 'none') continue;
      references.push({ key: bare ?? '', label: `${tag} ${bare ?? ''}`, line, dynamic: true });
      continue;
    }
    const key = tag === 'incluir' ? `componentes/${quoted}` : tag === 'extender' ? `layouts/${quoted}` : quoted;
    references.push({ key, label: `${tag} "${quoted}"`, line });
  }
  return references;
}

/** Ruta del archivo de un componente o layout a partir de su clave (componentes/x → templates/componentes/x.html). */
export function partFile(key: string): string {
  return `templates/${key}.html`;
}

/** Traduce las etiquetas en español a Liquid. Las variables ({{ }}) no se tocan. */
export function translateTemplate(source: string): string {
  return source.replace(TAG, (whole, open: string, inner: string, close: string) => {
    const body = inner.trim();
    const part = translatePartTag(body);
    if (part) return `{%${open} ${part} ${close}%}`;
    for (const [pattern, replacement] of KEYWORDS) {
      if (pattern.test(body)) {
        const translated = body.replace(pattern, replacement);
        const head = translated.split(/\s/)[0];
        const needsWords = ['if', 'elsif', 'unless', 'for'].includes(head!);
        return `{%${open} ${needsWords ? translateWords(translated) : translated} ${close}%}`;
      }
    }
    const head = body.split(/\s/)[0];
    if (['if', 'elsif', 'unless', 'for'].includes(head!)) return `{%${open} ${translateWords(body)} ${close}%}`;
    return whole;
  });
}

/** Filtros en español que añade Goblins (además de los de Liquid: upcase, date, truncate…). */
export const SPANISH_FILTERS = [
  'mayusculas',
  'minusculas',
  'capitalizar',
  'recortar',
  'recortar_palabras',
  'fecha',
  'fecha_corta',
  'hace',
  'plural',
  'por_defecto',
  'unir',
  'primero',
  'ultimo',
  'tamano',
  'invertir',
  'ordenar',
  'escapar',
  'sin_html',
  'reemplazar',
  'icono',
] as const;

/** Nombres de las variables integradas: una variable propia no puede llamarse igual. */
export const RESERVED_NAMES = [
  'comunidad',
  'usuario',
  'categorias',
  'foros',
  'ultimos_temas',
  'estadisticas',
  'paginas',
  'pagina',
  'fecha',
  'componentes',
  'tema',
  'foro',
  'mensaje',
  'mensajes',
  'temas',
  'forloop',
  // Barra lateral.
  'marca',
  'navegacion',
  'accesos',
  'menu_cuenta',
  'cuenta',
  'perfil',
  'avisos',
  'hay_sin_leer',
  'conversaciones',
  'nueva_url',
  'conversacion',
  'registro_url',
  'login_url',
  'perfil_url',
  // Directorio de miembros.
  'miembros',
  'total',
  'campos_perfil',
  'busqueda',
  'orden',
  'dir',
  'rol_filtro',
  'vista',
  // Páginas de extensiones.
  'extension',
  // Tienda e inventario.
  'moneda',
  'saldo',
  'articulos',
  'persona',
  'es_mio',
  'inventario_url',
  'tienda_url',
  'migas',
  'pagina_actual',
  'total_paginas',
  // Búsqueda.
  'resultados',
  'busqueda_tipo',
  'busqueda_autor',
  'busqueda_foro',
  'sin_palabras',
  // Palabras de las condiciones: una variable así se confundiría con «y» / «o».
  'y',
  'o',
] as const;

export const VARIABLE_NAME = /^[a-z_][a-z0-9_]{0,49}$/;


/** HTML de confianza (las variables propias de los administradores): se pinta sin escapar. */
export class TrustedHtml {
  constructor(readonly html: string) {}
  toString(): string {
    return this.html;
  }
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const isEmpty = (value: unknown) => value === null || value === undefined || value === false || value === '' || (Array.isArray(value) && value.length === 0);

function relative(value: unknown): string {
  const date = new Date(text(value));
  if (Number.isNaN(date.getTime())) return text(value);
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return 'ahora mismo';
}

const FILTERS: Record<(typeof SPANISH_FILTERS)[number], (value: unknown, ...args: unknown[]) => unknown> = {
  mayusculas: (v) => text(v).toLocaleUpperCase('es'),
  minusculas: (v) => text(v).toLocaleLowerCase('es'),
  capitalizar: (v) => text(v).charAt(0).toLocaleUpperCase('es') + text(v).slice(1),
  recortar: (v, length = 50, end = '…') => (text(v).length > Number(length) ? text(v).slice(0, Number(length)).trimEnd() + text(end) : text(v)),
  recortar_palabras: (v, words = 15, end = '…') => {
    const parts = text(v).split(/\s+/);
    return parts.length > Number(words) ? parts.slice(0, Number(words)).join(' ') + text(end) : text(v);
  },
  fecha: (v) => {
    const date = new Date(text(v));
    return Number.isNaN(date.getTime()) ? text(v) : date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
  },
  fecha_corta: (v) => {
    const date = new Date(text(v));
    return Number.isNaN(date.getTime()) ? text(v) : date.toLocaleDateString('es-ES');
  },
  hace: relative,
  plural: (v, singular = '', plural = '') => `${text(v)} ${Number(v) === 1 ? text(singular) : text(plural)}`,
  por_defecto: (v, fallback = '') => (isEmpty(v) ? fallback : v),
  unir: (v, separator = ', ') => (Array.isArray(v) ? v.map(text).join(text(separator)) : text(v)),
  primero: (v) => (Array.isArray(v) ? v[0] : text(v).charAt(0)),
  ultimo: (v) => (Array.isArray(v) ? v[v.length - 1] : text(v).slice(-1)),
  tamano: (v) => (Array.isArray(v) ? v.length : text(v).length),
  invertir: (v) => (Array.isArray(v) ? [...v].reverse() : [...text(v)].reverse().join('')),
  ordenar: (v, property) =>
    Array.isArray(v)
      ? [...v].sort((a, b) => {
          const x = property ? (a as Record<string, unknown>)?.[text(property)] : a;
          const y = property ? (b as Record<string, unknown>)?.[text(property)] : b;
          return typeof x === 'number' && typeof y === 'number' ? x - y : text(x).localeCompare(text(y), 'es');
        })
      : v,
  escapar: (v) => escapeHtml(text(v)),
  sin_html: (v) => text(v).replace(/<[^>]*>/g, ''),
  reemplazar: (v, from = '', to = '') => text(v).split(text(from)).join(text(to)),
  // Sin biblioteca publicada, solo Lucide (el motor de cada biblioteca lo sustituye: ver getEngine).
  icono: (v, size, stroke) => iconHtml(undefined, text(v), size, stroke),
};

/**
 * {{ "nombre" | icono: tamaño, grosor }}: el icono propio (icons/<nombre>.svg, ya saneado al
 * publicar) o el de Lucide por su nombre o alias en español. Si no existe, nada.
 */
function iconHtml(library: Record<string, string> | undefined, name: string, size?: unknown, stroke?: unknown): TrustedHtml {
  const px = Number(size) > 0 && Number(size) <= 512 ? Number(size) : undefined;
  const custom = library?.[`iconos/${name}`];
  if (custom) {
    const style = px ? ` style="--icono-tamano:${px}px"` : '';
    return new TrustedHtml(`<span class="icono icono-propio icono-${escapeHtml(name)}"${style} aria-hidden="true">${custom}</span>`);
  }
  const lucide = lucideName(name);
  if (!lucide) return new TrustedHtml('');
  const width = Number(stroke) > 0 && Number(stroke) <= 4 ? Number(stroke) : 2;
  return new TrustedHtml(lucideSvg(lucide, px, width));
}

/**
 * Componentes y layouts publicados (claves componentes/<nombre> y layouts/<nombre>), ya traducidos,
 * como «sistema de archivos» del motor: incluir y extender solo leen de aquí (nunca del servidor).
 */
function partsFs(library: Record<string, string>) {
  const parts = new Map<string, string>();
  for (const [key, source] of Object.entries(library)) {
    if (/^(componentes|layouts)\//.test(key)) parts.set(key, translateTemplate(source));
  }
  const read = (file: string): string => {
    const source = parts.get(file);
    if (source === undefined) throw new Error(`no existe ${partFile(file)}`);
    return source;
  };
  return {
    sep: '/',
    exists: async (file: string) => parts.has(file),
    existsSync: (file: string) => parts.has(file),
    readFile: async (file: string) => read(file),
    readFileSync: read,
    // Los nombres ya son la clave completa: no hay carpetas ni rutas relativas.
    resolve: (_dir: string, file: string, ext: string) => `${file}${ext}`,
    dirname: () => '',
  };
}

const EMPTY_LIBRARY: Record<string, string> = {};
const engines = new WeakMap<Record<string, string>, Liquid>();

function getEngine(library: Record<string, string> = EMPTY_LIBRARY): Liquid {
  const cached = engines.get(library);
  if (cached) return cached;
  const engine = new Liquid({
    // Lo que viene de los miembros (títulos, nombres…) se escapa; el HTML de confianza no.
    outputEscape: (value: unknown) => (value instanceof TrustedHtml ? value.html : escapeHtml(text(value))),
    strictFilters: true,
    ownPropertyOnly: true,
    // Límites para que una plantilla con un bucle enorme no cuelgue la página.
    renderLimit: 1000,
    parseLimit: 1_000_000,
    memoryLimit: 20_000_000,
    fs: partsFs(library),
    extname: '',
    relativeReference: false,
    cache: false,
  });
  for (const [name, filter] of Object.entries(FILTERS)) {
    engine.registerFilter(name, (value: unknown, ...args: unknown[]) => filter(value instanceof TrustedHtml ? value.html : value, ...args));
  }
  // Los iconos propios de esta biblioteca tienen prioridad sobre los de Lucide.
  engine.registerFilter('icono', (value: unknown, size?: unknown, stroke?: unknown) => iconHtml(library, text(value), size, stroke));
  engines.set(library, engine);
  return engine;
}

/** Si un texto tiene algo de plantilla (si no, se pinta tal cual sin pasar por el motor). */
export function hasTemplate(source: string): boolean {
  return source.includes('{{') || source.includes('{%');
}

/**
 * Pinta una plantilla con los datos. library: las plantillas publicadas (de ahí salen los
 * componentes y layouts; debe ser siempre el mismo objeto mientras no cambie). Lanza un error con
 * mensaje legible si falla.
 */
export async function renderTemplate(source: string, data: Record<string, unknown>, library?: Record<string, string>): Promise<string> {
  if (!hasTemplate(source)) return source;
  return getEngine(library).parseAndRender(translateTemplate(source), data);
}

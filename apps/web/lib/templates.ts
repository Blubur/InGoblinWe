/**
 * Plantillas de la personalización (Fase 6): Liquid con etiquetas y filtros en español.
 *
 * MANTENER IGUAL QUE apps/api/src/customization/templates.ts en la traducción de etiquetas, los
 * nombres de filtros y los nombres reservados (la API valida al publicar con la misma sintaxis).
 * Aquí, además, se implementan los filtros y se pintan las plantillas en el navegador.
 */
import { Liquid } from 'liquidjs';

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

/** Traduce las etiquetas en español a Liquid. Las variables ({{ }}) no se tocan. */
export function translateTemplate(source: string): string {
  return source.replace(TAG, (whole, open: string, inner: string, close: string) => {
    const body = inner.trim();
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
};

let engine: Liquid | undefined;
function getEngine(): Liquid {
  if (engine) return engine;
  engine = new Liquid({
    // Lo que viene de los miembros (títulos, nombres…) se escapa; el HTML de confianza no.
    outputEscape: (value: unknown) => (value instanceof TrustedHtml ? value.html : escapeHtml(text(value))),
    strictFilters: true,
    ownPropertyOnly: true,
    // Límites para que una plantilla con un bucle enorme no cuelgue la página.
    renderLimit: 1000,
    parseLimit: 1_000_000,
    memoryLimit: 20_000_000,
  });
  for (const [name, filter] of Object.entries(FILTERS)) {
    engine.registerFilter(name, (value: unknown, ...args: unknown[]) => filter(value instanceof TrustedHtml ? value.html : value, ...args));
  }
  return engine;
}

/** Si un texto tiene algo de plantilla (si no, se pinta tal cual sin pasar por el motor). */
export function hasTemplate(source: string): boolean {
  return source.includes('{{') || source.includes('{%');
}

/** Pinta una plantilla con los datos. Lanza un error con mensaje legible si falla. */
export async function renderTemplate(source: string, data: Record<string, unknown>): Promise<string> {
  if (!hasTemplate(source)) return source;
  return getEngine().parseAndRender(translateTemplate(source), data);
}

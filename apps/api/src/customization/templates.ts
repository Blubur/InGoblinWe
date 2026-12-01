/**
 * Plantillas de la personalización (Fase 6): Liquid con etiquetas y filtros en español.
 *
 * MANTENER IGUAL QUE apps/web/lib/templates.ts (la web pinta las plantillas y la API las valida al
 * publicar; las dos deben entender exactamente la misma sintaxis).
 *
 *   {{ comunidad.nombre }}                         variables
 *   {% si usuario.es_admin %}…{% sino %}…{% finsi %}   condiciones (también sinosi, y, o, contiene)
 *   {% para tema en ultimos_temas limite:5 %}…{% finpara %}   bucles
 *   {% asignar x = … %}, {% capturar x %}…{% fincapturar %}, {% comentario %}…{% fincomentario %}
 *
 * Las etiquetas de Liquid en inglés (if, for, assign…) también valen.
 */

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
  'migas',
  'pagina_actual',
  'total_paginas',
  // Palabras de las condiciones: una variable así se confundiría con «y» / «o».
  'y',
  'o',
] as const;

export const VARIABLE_NAME = /^[a-z_][a-z0-9_]{0,49}$/;

type LiquidModule = typeof import('liquidjs');
let liquidModule: Promise<LiquidModule> | undefined;
/** LiquidJS se carga solo cuando hay que validar plantillas. */
export function loadLiquid(): Promise<LiquidModule> {
  liquidModule ??= import('liquidjs');
  return liquidModule;
}

/**
 * Comprueba la sintaxis de una plantilla (sin pintarla). Devuelve null si está bien, o el mensaje
 * y la línea del error. Si LiquidJS no está instalado, no comprueba nada (devuelve null).
 */
export async function checkTemplate(source: string): Promise<{ line?: number; message: string } | null> {
  if (!source.includes('{{') && !source.includes('{%')) return null;
  let liquid: LiquidModule;
  try {
    liquid = await loadLiquid();
  } catch {
    return null;
  }
  const engine = new liquid.Liquid({ strictFilters: true, ownPropertyOnly: true });
  for (const name of SPANISH_FILTERS) engine.registerFilter(name, (value: unknown) => value);
  try {
    engine.parse(translateTemplate(source));
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const line = /line:(\d+)/.exec(message);
    return { line: line ? Number(line[1]) : undefined, message: message.replace(/, line:\d+, col:\d+/, '').split('\n')[0]! };
  }
}

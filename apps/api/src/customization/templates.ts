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
 *   {% incluir "tarjeta" titulo: "Hola" %}        componente de templates/componentes/tarjeta.html
 *   {% extender "base" %} + {% bloque contenido %}…{% finbloque %}   layout de templates/layouts/base.html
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
  'migas',
  'pagina_actual',
  'total_paginas',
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
  // Clasificación.
  'clasificacion',
  'medida',
  'medida_texto',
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

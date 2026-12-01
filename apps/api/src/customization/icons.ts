/**
 * Iconos de las plantillas ({{ "nombre" | icono }}, documento unificado 8.1).
 *
 * - Lucide es la biblioteca de Goblins (los que hay en apps/web/lib/icons.ts) y se pueden pedir por
 *   su nombre en inglés o por un alias en español.
 * - Cada comunidad puede subir los suyos a icons/<nombre>.svg; un icono propio con el mismo nombre
 *   que uno de Lucide lo sustituye en todas las plantillas (sin tocarlas).
 *
 * MANTENER IGUAL QUE apps/web/lib/icons.ts en los nombres y los alias (la API los comprueba al
 * publicar; la web los pinta).
 */

export const LUCIDE_NAMES = [
  'link',
  'check',
  'globe',
  'book-open',
  'scroll-text',
  'music',
  'image',
  'map',
  'swords',
  'shield',
  'star',
  'heart',
  'feather',
  'dices',
  'message-circle',
  'user',
  'mail',
  'bell',
  'x',
  'plus',
  'minus',
  'chevron-right',
  'chevron-left',
  'chevron-down',
  'chevron-up',
  'arrow-right',
  'arrow-left',
  'search',
  'house',
  'calendar',
  'clock',
  'eye',
  'lock',
  'users',
  'crown',
  'flame',
  'sun',
  'moon',
  'gift',
  'flag',
  'bookmark',
  'trash-2',
  'pencil',
  'info',
  'triangle-alert',
  'map-pin',
  'log-out',
  'external-link',
  'menu',
  'shopping-bag',
  'zap',
] as const;

/** Nombres en español → nombre de Lucide. */
export const ICON_ALIASES: Record<string, (typeof LUCIDE_NAMES)[number]> = {
  enlace: 'link',
  hecho: 'check',
  mundo: 'globe',
  libro: 'book-open',
  pergamino: 'scroll-text',
  musica: 'music',
  imagen: 'image',
  mapa: 'map',
  espadas: 'swords',
  escudo: 'shield',
  estrella: 'star',
  corazon: 'heart',
  pluma: 'feather',
  dados: 'dices',
  mensaje: 'message-circle',
  usuario: 'user',
  correo: 'mail',
  campana: 'bell',
  cerrar: 'x',
  mas: 'plus',
  menos: 'minus',
  derecha: 'chevron-right',
  izquierda: 'chevron-left',
  abajo: 'chevron-down',
  arriba: 'chevron-up',
  siguiente: 'arrow-right',
  anterior: 'arrow-left',
  buscar: 'search',
  inicio: 'house',
  calendario: 'calendar',
  reloj: 'clock',
  ver: 'eye',
  candado: 'lock',
  usuarios: 'users',
  corona: 'crown',
  fuego: 'flame',
  sol: 'sun',
  luna: 'moon',
  regalo: 'gift',
  bandera: 'flag',
  marcador: 'bookmark',
  papelera: 'trash-2',
  lapiz: 'pencil',
  informacion: 'info',
  aviso: 'triangle-alert',
  ubicacion: 'map-pin',
  salir: 'log-out',
  enlace_externo: 'external-link',
  tienda: 'shopping-bag',
  rayo: 'zap',
};

export const ICON_NAME = /^[a-z0-9_-]{1,50}$/;
export const MAX_ICONS = 200;
export const MAX_ICON_CHARS = 20_000;

/** Si un nombre es un icono de Lucide (por su nombre o un alias). */
export function isBuiltInIcon(name: string): boolean {
  return (LUCIDE_NAMES as readonly string[]).includes(name) || Object.hasOwn(ICON_ALIASES, name);
}

/** Iconos que usa una plantilla ({{ "nombre" | icono }}), con su línea. */
export function iconReferences(source: string): { name: string; line: number }[] {
  const references: { name: string; line: number }[] = [];
  for (const match of source.matchAll(/(["'])([^"'\n]{1,60})\1\s*\|\s*icono\b/g)) {
    references.push({ name: match[2]!, line: source.slice(0, match.index).split('\n').length });
  }
  return references;
}

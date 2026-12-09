import { escapeHtml } from './templates';

/**
 * Los resultados de la búsqueda traen las coincidencias entre \u0002 y \u0003 (la API los quita
 * antes del texto de los mensajes, así que no pueden venir de quien escribe).
 */
const START = '\u0002';
const END = '\u0003';

/** Trozos de texto: los impares son coincidencias. */
export function markedParts(text: string): string[] {
  return text.split(new RegExp(`${START}|${END}`));
}

/** El texto sin marcas. */
export function unmarked(text: string): string {
  return text.replaceAll(START, '').replaceAll(END, '');
}

/** HTML escapado con las coincidencias en <mark> (para las plantillas). */
export function markedHtml(text: string): string {
  return markedParts(text)
    .map((part, i) => (i % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join('');
}

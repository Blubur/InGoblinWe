/**
 * Filtro de palabras de la comunidad: «censurar» sustituye la palabra por asteriscos y «bloquear»
 * no deja publicar. Solo mira el texto (no los atributos ni las etiquetas del HTML) y palabras
 * completas, sin distinguir mayúsculas.
 */
import type { WordFilterEntry } from '@goblins/database';

export type FilterResult = { ok: true; text: string; censored: boolean } | { ok: false; word: string };

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternFor(word: string): RegExp {
  // Palabra completa: sin letras ni números pegados (también acentos y ñ).
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(word.trim())}(?![\\p{L}\\p{N}])`, 'giu');
}

function filterSegment(text: string, entries: WordFilterEntry[]): FilterResult {
  let censored = false;
  let out = text;
  for (const entry of entries) {
    if (!entry.palabra.trim()) continue;
    const pattern = patternFor(entry.palabra);
    if (entry.accion === 'bloquear') {
      if (pattern.test(out)) return { ok: false, word: entry.palabra.trim() };
      continue;
    }
    out = out.replace(pattern, (match) => {
      censored = true;
      return '*'.repeat([...match].length);
    });
  }
  return { ok: true, text: out, censored };
}

/** Texto plano (títulos, asuntos). */
export function filterText(text: string, entries: WordFilterEntry[]): FilterResult {
  if (entries.length === 0) return { ok: true, text, censored: false };
  return filterSegment(text, entries);
}

/** HTML ya limpio: solo el texto entre etiquetas. */
export function filterHtml(html: string, entries: WordFilterEntry[]): FilterResult {
  if (entries.length === 0) return { ok: true, text: html, censored: false };
  let censored = false;
  const parts = html.split(/(<[^>]*>)/);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i]!.startsWith('<')) continue;
    const result = filterSegment(parts[i]!, entries);
    if (!result.ok) return result;
    parts[i] = result.text;
    censored ||= result.censored;
  }
  return { ok: true, text: parts.join(''), censored };
}

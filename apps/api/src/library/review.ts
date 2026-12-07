/**
 * Biblioteca comunitaria: reglas puras (sin base de datos) para probarlas aparte.
 *
 * Revisión mixta (decisión del 2-12-2026): lo que no lleva JavaScript sale aprobado al momento; las
 * extensiones y cualquier tema o plantilla con JS esperan a que la plataforma lo apruebe.
 */
import { createHash } from 'node:crypto';
import type { LibraryFile, LibraryKind } from '@goblins/database';

/** Licencias que se pueden elegir. Todo lo de la biblioteca es gratis. */
export const LIBRARY_LICENSES = [
  'CC0 1.0',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'CC BY-NC 4.0',
  'MIT',
  'Apache-2.0',
  'GPL-3.0',
  'Otra (ver descripción)',
] as const;

/** Etiquetas de cada tipo, para mensajes. */
export const KIND_LABELS: Record<LibraryKind, string> = {
  tema: 'tema',
  plantillas: 'plantillas',
  iconos: 'iconos',
  extension: 'extensión',
};

/** Atributos on…= dentro de una etiqueta HTML (onclick="…", onload='…'). */
const INLINE_HANDLER = /<[a-z][^>]*\son[a-z]+\s*=/i;

/**
 * Si unos archivos llevan JavaScript: scripts/ o .js, <script>, manejadores on…= en etiquetas o
 * enlaces javascript:. Es una señal para mandarlo a revisión, no un saneado (eso se hace igual al
 * publicar la personalización y al ejecutar las extensiones).
 */
export function containsScripts(files: readonly LibraryFile[]): boolean {
  return files.some(
    (file) =>
      file.path.startsWith('scripts/') ||
      /\.js$/i.test(file.path) ||
      /<script\b/i.test(file.content) ||
      /javascript\s*:/i.test(file.content) ||
      (/\.(html|svg|md|txt)$/i.test(file.path) && INLINE_HANDLER.test(file.content)),
  );
}

/** Las extensiones siempre se revisan; lo demás, solo si lleva JS. */
export function needsReview(kind: LibraryKind, files: readonly LibraryFile[]): boolean {
  return kind === 'extension' || containsScripts(files);
}

export function contentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** { ruta: sha256 } de lo que se instala, para saber después si alguien lo tocó. */
export function fileHashes(files: readonly LibraryFile[]): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const file of files) hashes[file.path.toLowerCase()] = contentHash(file.content);
  return hashes;
}

/**
 * Archivos instalados que se han cambiado desde entonces (los que ya no existen no cuentan: al
 * actualizar se vuelven a crear). Ordenados.
 */
export function modifiedPaths(installed: Record<string, string>, current: readonly LibraryFile[]): string[] {
  const modified: string[] = [];
  for (const file of current) {
    const key = file.path.toLowerCase();
    const before = installed[key];
    if (before !== undefined && before !== contentHash(file.content)) modified.push(file.path);
  }
  return modified.sort();
}

/** Un nombre que no choque con los que ya hay (para el tema donde se instala): «Bosque», «Bosque (2)»… */
export function uniqueName(base: string, taken: readonly string[], max = 60): string {
  const used = new Set(taken.map((name) => name.toLowerCase()));
  const trimmed = base.trim().slice(0, max) || 'Tema';
  if (!used.has(trimmed.toLowerCase())) return trimmed;
  for (let n = 2; n < 1000; n++) {
    const suffix = ` (${n})`;
    const candidate = `${trimmed.slice(0, max - suffix.length)}${suffix}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  return trimmed;
}

export type FileChangeStatus = 'nuevo' | 'borrado' | 'cambiado';

/** Un archivo que cambia entre dos versiones, con los dos contenidos para compararlos. */
export interface FileChange {
  path: string;
  status: FileChangeStatus;
  /** null si es nuevo. */
  before: string | null;
  /** null si se borra. */
  after: string | null;
  /** Líneas que aparecen y desaparecen (recuento aproximado, sin tener en cuenta el orden). */
  added: number;
  removed: number;
}

function splitLines(content: string): string[] {
  return content === '' ? [] : content.replace(/\r\n?/g, '\n').split('\n');
}

/** Cuántas líneas hay de más en `after` y de menos respecto a `before`, como multiconjuntos. */
export function lineChanges(before: string, after: string): { added: number; removed: number } {
  const counts = new Map<string, number>();
  for (const line of splitLines(before)) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of splitLines(after)) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else added++;
  }
  let removed = 0;
  for (const left of counts.values()) removed += left;
  return { added, removed };
}

/**
 * Qué cambia de una versión a otra: archivos nuevos, borrados y cambiados (las rutas se comparan
 * sin mayúsculas, como al instalar), ordenados por ruta; y cuántos se quedan igual.
 */
export function diffFiles(before: readonly LibraryFile[], after: readonly LibraryFile[]): { files: FileChange[]; unchanged: number } {
  const old = new Map(before.map((file) => [file.path.toLowerCase(), file]));
  const files: FileChange[] = [];
  let unchanged = 0;
  for (const file of after) {
    const key = file.path.toLowerCase();
    const previous = old.get(key);
    old.delete(key);
    if (!previous) {
      files.push({ path: file.path, status: 'nuevo', before: null, after: file.content, ...lineChanges('', file.content) });
    } else if (previous.content === file.content) {
      unchanged++;
    } else {
      files.push({ path: file.path, status: 'cambiado', before: previous.content, after: file.content, ...lineChanges(previous.content, file.content) });
    }
  }
  for (const file of old.values()) {
    files.push({ path: file.path, status: 'borrado', before: file.content, after: null, ...lineChanges(file.content, '') });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, unchanged };
}

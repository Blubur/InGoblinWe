/** Fecha y hora legibles en español. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Una cuenta borrada deja sus mensajes sin autor (author_id nulo). */
export function authorLabel(name: string | null): string {
  return name ?? 'Usuario eliminado';
}

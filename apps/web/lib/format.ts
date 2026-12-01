import type { Conversation } from './api';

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

/** Nombres de los demás participantes («Ana, Bea y 3 más»). */
export function otherNames(conversation: Pick<Conversation, 'participants'>, myId: string): string {
  const others = conversation.participants.filter((p) => p.userId !== myId).map((p) => p.displayName);
  if (others.length === 0) return 'Solo tú';
  if (others.length <= 3) return others.join(', ');
  return `${others.slice(0, 3).join(', ')} y ${others.length - 3} más`;
}

/** Dirección corta del perfil de un miembro de esta comunidad: /u23. */
export function profilePath(memberNumber: number): string {
  return `/u${memberNumber}`;
}

/** Enlace al perfil desde un id o un número de miembro («23» → /u23). */
export function profileHref(ref: string): string {
  return /^\d+$/.test(ref) ? `/u${ref}` : `/users/${ref}`;
}

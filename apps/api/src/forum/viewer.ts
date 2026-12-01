import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  loadResolver,
  type AccessResolver,
  type AccessResult,
  type Permission,
  type Pool,
} from '@goblins/database';

/** Quién hace la petición dentro de la comunidad. La comunidad sale del host, nunca del cliente. */
export interface Viewer {
  communityId: string;
  userId: string;
  isAdmin: boolean;
  /** Tiene que confirmar su correo antes de participar. */
  mustVerifyEmail?: boolean;
  /** Silenciado: hasta cuándo (null: sin fecha) y por qué. */
  silenced?: { until: string | null; reason: string };
}

/** «hasta el 3 de diciembre a las 18:00» o «sin fecha de fin». */
export function sanctionUntil(until: string | null): string {
  if (!until) return 'sin fecha de fin';
  return `hasta el ${new Date(until).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Madrid' })}`;
}

/**
 * Publicar, escribir mensajes, comprar…: hace falta haber confirmado el correo (si se pide) y no
 * estar silenciado.
 */
export function requireCanParticipate(viewer: Viewer): void {
  if (viewer.silenced) {
    const reason = viewer.silenced.reason ? ` Motivo: ${viewer.silenced.reason}` : '';
    throw new ForbiddenException(`Estás silenciado en esta comunidad (${sanctionUntil(viewer.silenced.until)}): puedes leer, pero no participar.${reason}`);
  }
  if (viewer.mustVerifyEmail) {
    throw new ForbiddenException('Confirma tu correo para participar: te hemos enviado un enlace (puedes pedir otro desde el aviso de arriba)');
  }
}

export function resolverFor(pool: Pool, viewer: Viewer): Promise<AccessResolver> {
  return loadResolver(pool, viewer.communityId, viewer.userId, viewer.isAdmin);
}

/**
 * Traduce un resultado de acceso. Lo que no existe y lo secreto responden igual (404), para
 * que no se pueda averiguar qué hay escondido. Lo visible pero privado responde 403.
 */
export function requireEntry(result: AccessResult | null, notFoundMessage: string): void {
  if (!result || (!result.allowed && !result.listed)) throw new NotFoundException(notFoundMessage);
  if (!result.allowed) throw new ForbiddenException('No tienes acceso a esto');
}

/** Si quien mira tiene un permiso de comunidad (los administradores, siempre). */
export async function hasCommunityPermission(pool: Pool, viewer: Viewer, permission: Permission): Promise<boolean> {
  if (viewer.isAdmin) return true;
  return (await resolverFor(pool, viewer)).can(permission);
}

export function requirePermission(allowed: boolean, message: string): void {
  if (!allowed) throw new ForbiddenException(message);
}

export type { Permission };

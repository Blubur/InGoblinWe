import type { NextFunction, Request, Response } from 'express';
import type { PlatformMaintenance } from '@goblins/database';
import type { AuthRequest } from '../auth/auth';

/**
 * Estado del mantenimiento para esta petición (solo en las de una comunidad, y solo si está activo):
 * el mensaje y si quien pide lo salta por ser cuenta propietaria. GET /tenant lo devuelve para que la
 * web sepa si enseñar la página de mantenimiento.
 */
export interface MaintenanceState {
  message: string;
  bypass: boolean;
}

export type MaintenanceRequest = AuthRequest & { maintenance?: MaintenanceState };

export interface MaintenanceMiddlewareOptions {
  /** Lee el ajuste (getPlatformMaintenance sobre el pool). */
  load: () => Promise<PlatformMaintenance>;
  /** Si la cuenta es propietaria de la plataforma (solo se pregunta con el mantenimiento activo). */
  isOwner: (userId: string) => Promise<boolean>;
  /** Cuánto se recuerda el ajuste antes de volver a leerlo (ms). Por defecto, 5 segundos. */
  ttlMs?: number;
  now?: () => number;
}

/**
 * Lo que sigue abierto con el mantenimiento activo: saber a qué comunidad se va (para enseñar la
 * página de mantenimiento), entrar, salir y ver la sesión (para que una cuenta propietaria pueda
 * iniciar sesión en la comunidad y comprobarla) y recuperar la contraseña. El registro y todo lo
 * demás quedan cerrados.
 */
const OPEN_PATHS = new Set([
  '/api/v1/tenant',
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
  '/api/v1/auth/me',
  // Una cuenta propietaria que no recuerde su contraseña tiene que poder recuperarla.
  '/api/v1/auth/forgot-password',
  '/api/v1/auth/reset-password',
]);

export const DEFAULT_MAINTENANCE_MESSAGE = 'Estamos haciendo tareas de mantenimiento. Vuelve dentro de un rato.';

/**
 * Modo mantenimiento: con él activo, las peticiones a una comunidad responden 503 salvo las de
 * OPEN_PATHS y las de las cuentas propietarias. El panel central no se ve afectado. Va después del
 * middleware de sesión, porque necesita saber quién pide.
 */
export function createMaintenanceMiddleware(options: MaintenanceMiddlewareOptions) {
  const ttl = options.ttlMs ?? 5_000;
  const now = options.now ?? Date.now;
  let cached: { value: PlatformMaintenance; at: number } | undefined;

  async function current(): Promise<PlatformMaintenance> {
    if (cached && now() - cached.at < ttl) return cached.value;
    const value = await options.load();
    cached = { value, at: now() };
    return value;
  }

  return async (request: Request, res: Response, next: NextFunction): Promise<void> => {
    const req = request as MaintenanceRequest;
    try {
      if (req.tenant?.kind !== 'community') return next();
      const setting = await current();
      if (!setting.enabled) return next();

      const bypass = req.auth ? await options.isOwner(req.auth.userId) : false;
      const message = setting.message.trim() || DEFAULT_MAINTENANCE_MESSAGE;
      req.maintenance = { message, bypass };
      if (bypass || OPEN_PATHS.has(req.path)) return next();

      res.status(503).json({ statusCode: 503, message, maintenance: true });
    } catch (error) {
      next(error);
    }
  };
}

import { z } from 'zod';

export const userIdSchema = z.uuid({ message: 'Identificador de cuenta no válido' });

/** Cambios que el propietario puede hacer en una cuenta. Por ahora, solo el interruptor de creador. */
export const updateUserSchema = z.object({
  canCreateCommunities: z.boolean({ message: 'canCreateCommunities debe ser true o false' }),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** PATCH /platform/users/:id/status */
export const setUserStatusSchema = z.object({
  status: z.enum(['active', 'disabled'], { message: 'status debe ser "active" o "disabled"' }),
});

/** GET /platform/audit-log?before=… (fecha ISO de la última entrada ya vista, para paginar). */
export const auditLogQuery = z.object({
  before: z.iso.datetime({ offset: true, message: 'before debe ser una fecha ISO' }).optional(),
});

/** PUT /platform/banner */
export const setBannerSchema = z.object({
  message: z.string().trim().max(500, 'Como mucho 500 caracteres'),
  enabled: z.boolean({ message: 'enabled debe ser true o false' }),
});

/** Modo mantenimiento: el mensaje puede ir vacío (se usa uno por defecto). */
export const setMaintenanceSchema = z.object({
  message: z.string().trim().max(500, 'Como mucho 500 caracteres'),
  enabled: z.boolean({ message: 'enabled debe ser true o false' }),
});

/** Enviar a una cuenta el enlace para restablecer la contraseña desde el panel. */
export const sendPasswordResetSchema = z.object({
  closeSessions: z.boolean({ message: 'closeSessions debe ser true o false' }),
});

/** POST /platform/blocklist: el valor se normaliza y se valida después (ver auth/blocklist.ts). */
export const addBlockSchema = z.object({
  kind: z.enum(['ip', 'email'], { message: 'kind debe ser "ip" o "email"' }),
  value: z.string().trim().min(1, 'Escribe una IP, un rango, un correo o un dominio').max(254, 'Como mucho 254 caracteres'),
  reason: z.string().trim().max(300, 'Como mucho 300 caracteres').default(''),
  /** null o sin poner: no caduca. */
  expiresInDays: z.number().int().min(1, 'Al menos 1 día').max(3650, 'Como mucho 3650 días').nullable().default(null),
});

export const blockIdSchema = z.uuid({ message: 'Identificador de entrada no válido' });

/** GET /platform/login-failures?hours=24 */
export const loginFailuresQuery = z.object({
  hours: z.coerce.number().int().min(1).max(24 * 30).default(24),
});

/** PATCH /platform/users/:id/email */
export const changeUserEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ message: 'El email no es válido' })),
});

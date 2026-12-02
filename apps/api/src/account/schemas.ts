import { z } from 'zod';
import { DIRECTORY_SORTS } from '@goblins/database';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth/password';

// Los límites coinciden con los CHECK de la migración 0009 y de 0002.

const displayName = z.string().trim().min(1, 'El nombre es obligatorio').max(64, 'Máximo 64 caracteres');
const bio = z.string().trim().max(1000, 'Máximo 1.000 caracteres');
const signature = z.string().trim().max(300, 'Máximo 300 caracteres');

/**
 * Avatar: enlace a una imagen alojada fuera, o '' para quitarlo. Solo https (sin contenido mixto)
 * y sin usuario ni contraseña en la dirección. El servidor no la descarga nunca.
 */
export const avatarUrl = z
  .string()
  .trim()
  .max(500, 'Máximo 500 caracteres')
  .refine((value) => value === '' || isSafeImageUrl(value), 'El avatar debe ser un enlace https:// a una imagen');

function isSafeImageUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export const updateProfileSchema = z
  .object({
    displayName: displayName.optional(),
    bio: bio.optional(),
    signature: signature.optional(),
    avatarUrl: avatarUrl.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'No hay nada que cambiar');

const currentPassword = z.string().min(1, 'Indica tu contraseña actual').max(PASSWORD_MAX_LENGTH);

export const changePasswordSchema = z
  .object({
    currentPassword,
    newPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
      .max(PASSWORD_MAX_LENGTH, `La contraseña admite como máximo ${PASSWORD_MAX_LENGTH} caracteres`),
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: 'La nueva contraseña debe ser distinta de la actual',
    path: ['newPassword'],
  });

export const changeEmailSchema = z.object({
  currentPassword,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email({ message: 'El email no es válido' })),
});

/** Verificación en dos pasos: empezar a configurarla pide la contraseña. */
export const twoFactorSetupSchema = z.object({ currentPassword });

/** Confirmarla, con el primer código de la app. */
export const twoFactorEnableSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'El código son 6 cifras'),
});

/** Quitarla: la contraseña y un código (de la app o de recuperación). */
export const twoFactorDisableSchema = z.object({
  currentPassword,
  code: z.string().trim().min(1, 'Escribe un código de la app o de recuperación').max(20),
});

export const snippetSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'Máximo 100 caracteres'),
  body: z.string().trim().min(1, 'El código está vacío').max(100_000, 'Máximo 100.000 caracteres'),
});

export const updateSnippetSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'Máximo 100 caracteres').optional(),
    body: z.string().trim().min(1, 'El código está vacío').max(100_000, 'Máximo 100.000 caracteres').optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'No hay nada que cambiar');

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;

/** Directorio de miembros (GET /directory): ?buscar=&rol=&grupo=&orden=&dir=&limit=&offset= */
export const directorySchema = z.object({
  buscar: z.string().trim().max(64, 'La búsqueda admite como máximo 64 caracteres').optional(),
  rol: z.enum(['admin', 'member'], { message: 'rol debe ser admin o member' }).optional(),
  grupo: z.uuid({ message: 'Grupo no válido' }).optional(),
  orden: z.enum(DIRECTORY_SORTS, { message: `orden debe ser: ${DIRECTORY_SORTS.join(', ')}` }).optional(),
  dir: z.enum(['asc', 'desc'], { message: 'dir debe ser asc o desc' }).optional(),
  limit: z.coerce.number().int().min(1, 'limit debe ser al menos 1').max(100, 'limit admite como máximo 100').optional(),
  offset: z.coerce.number().int().min(0, 'offset no puede ser negativo').max(1_000_000).optional(),
});
export type DirectoryQuery = z.infer<typeof directorySchema>;

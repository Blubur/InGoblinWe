import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../auth/password';

// Los límites coinciden con los CHECK de la migración 0009 y de 0002.

const displayName = z.string().trim().min(1, 'El nombre es obligatorio').max(64, 'Máximo 64 caracteres');
const bio = z.string().trim().max(1000, 'Máximo 1.000 caracteres');
const signature = z.string().trim().max(300, 'Máximo 300 caracteres');

export const updateProfileSchema = z
  .object({
    displayName: displayName.optional(),
    bio: bio.optional(),
    signature: signature.optional(),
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

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;

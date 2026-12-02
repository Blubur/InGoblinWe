import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './password';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'El email no es válido' }));

export const registerSchema = z.object({
  email,
  displayName: z.string().trim().min(1, 'El nombre es obligatorio').max(64, 'Máximo 64 caracteres'),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
    .max(PASSWORD_MAX_LENGTH, `La contraseña admite como máximo ${PASSWORD_MAX_LENGTH} caracteres`),
  /** Código de la verificación en dos pasos, si una cuenta que ya existe se une a la comunidad. */
  code: z.string().trim().max(20).optional(),
});

// En el login no se aplica la política de longitud: solo se comprueba la contraseña.
export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  /** Código de la verificación en dos pasos (de la app o de recuperación), si la cuenta la tiene. */
  code: z.string().trim().max(20).optional(),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(20, 'Enlace no válido').max(200, 'Enlace no válido'),
});

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(20, 'Enlace no válido').max(200, 'Enlace no válido'),
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
    .max(PASSWORD_MAX_LENGTH, `La contraseña admite como máximo ${PASSWORD_MAX_LENGTH} caracteres`),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

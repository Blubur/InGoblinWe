import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'es obligatoria'),
  REDIS_URL: z.string().min(1, 'es obligatoria'),
  PLATFORM_BASE_DOMAIN: z.string().min(1).default('localhost'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 90).default(24 * 7),
  // Secreto que comparten la web y la API para que la API acepte el host original
  // que reenvía el proxy de la web. Sin él, la API ignora ese host. Vacío = sin definir.
  PROXY_SHARED_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(32, 'debe tener al menos 32 caracteres').optional(),
  ),
  // Correo saliente con Resend (https://resend.com, tiene plan gratuito): la clave y el remitente,
  // p. ej. «Goblins <no-responder@tudominio.com>» (el dominio debe estar verificado en Resend).
  // Sin clave, en desarrollo los correos se escriben en el log; en producción no se envían.
  RESEND_API_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
  MAIL_FROM: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(3).optional()),
  // Verificación del correo de las cuentas nuevas: auto (si se pueden enviar correos), required o off.
  EMAIL_VERIFICATION: z.enum(['auto', 'required', 'off']).default('auto'),
});

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

interface Issue {
  path: ReadonlyArray<PropertyKey>;
  message: string;
}

function formatIssues(issues: ReadonlyArray<Issue>): string {
  return issues
    .map((issue) => `  - ${issue.path.map(String).join('.') || '(raíz)'}: ${issue.message}`)
    .join('\n');
}

/** Valida y tipa la configuración completa. Lanza ConfigError con un mensaje legible. */
export function parseConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(
      `Configuración inválida (revisa tu archivo .env):\n${formatIssues(result.error.issues)}`,
    );
  }
  return result.data;
}

const databaseEnvSchema = envSchema.pick({ DATABASE_URL: true });

/** Para herramientas (migraciones) que solo necesitan la base de datos. */
export function parseDatabaseUrl(source: NodeJS.ProcessEnv = process.env): string {
  const result = databaseEnvSchema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(
      `Configuración inválida (revisa tu archivo .env):\n${formatIssues(result.error.issues)}`,
    );
  }
  return result.data.DATABASE_URL;
}

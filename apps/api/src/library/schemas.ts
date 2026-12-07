import { z } from 'zod';
import { LIBRARY_KINDS } from '@goblins/database';
import { filePathSchema } from '../customization/schemas';
import { EXTENSION_KEY } from '../extensions/manifest';
import { LIBRARY_LICENSES } from './review';

const tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(30, 'Cada etiqueta, como mucho 30 caracteres')
  .regex(/^[\p{L}\p{N} _-]+$/u, 'Etiquetas: letras, números, espacios, - y _');

const previewUrl = z
  .string()
  .trim()
  .max(500, 'Enlace demasiado largo')
  .regex(/^https:\/\/[^\s"'<>]+$/, 'Las capturas son enlaces https a una imagen');

/** Datos descriptivos de un recurso. */
export const resourceMetaSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(80, 'Como mucho 80 caracteres'),
  summary: z.string().trim().max(200, 'El resumen, como mucho 200 caracteres').default(''),
  description: z.string().max(10_000, 'La descripción, como mucho 10.000 caracteres').default(''),
  tags: z
    .array(tag)
    .max(8, 'Como mucho 8 etiquetas')
    .default([])
    .transform((tags) => [...new Set(tags)]),
  license: z.enum(LIBRARY_LICENSES, { message: 'Elige una licencia de la lista' }),
  previewUrls: z.array(previewUrl).max(4, 'Como mucho 4 capturas').default([]),
});

export type ResourceMeta = z.infer<typeof resourceMetaSchema>;

/** De dónde salen los archivos: siempre de la propia comunidad, nunca del cliente. */
export const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tema'), environmentId: z.uuid({ message: 'Tema no válido' }).optional() }),
  z.object({
    kind: z.literal('plantillas'),
    environmentId: z.uuid({ message: 'Tema no válido' }).optional(),
    paths: z.array(filePathSchema).min(1, 'Elige al menos un archivo').max(300),
  }),
  z.object({
    kind: z.literal('iconos'),
    environmentId: z.uuid({ message: 'Tema no válido' }).optional(),
    /** Sin rutas: todos los de icons/. */
    paths: z.array(filePathSchema).max(300).optional(),
  }),
  z.object({ kind: z.literal('extension'), extensionKey: z.string().regex(EXTENSION_KEY, 'Extensión no válida') }),
]);

export type LibrarySource = z.infer<typeof sourceSchema>;

const versionFields = {
  /** En extensiones se ignora: manda la versión del manifiesto. */
  label: z.string().trim().max(40, 'Como mucho 40 caracteres').optional(),
  changelog: z.string().trim().max(2000, 'Las novedades, como mucho 2000 caracteres').default(''),
};

export const publishSchema = resourceMetaSchema.extend({ source: sourceSchema, ...versionFields });
export const addVersionSchema = z.object({ source: sourceSchema, ...versionFields });

export const catalogQuerySchema = z.object({
  tipo: z.enum(LIBRARY_KINDS).optional(),
  buscar: z.string().trim().max(100).optional(),
  orden: z.enum(['recientes', 'populares', 'nombre']).optional(),
  destacados: z
    .enum(['1', '0'])
    .optional()
    .transform((value) => value === '1'),
  pagina: z.coerce.number().int().min(1).max(1000).default(1),
});

export const authorStatusSchema = z.object({ status: z.enum(['activo', 'retirado']) });
export const ownerStatusSchema = z.object({ status: z.enum(['activo', 'bloqueado']) });
export const featuredSchema = z.object({ featured: z.boolean() });

export const installSchema = z.object({
  /** Plantillas e iconos: en qué tema copiarlos (por defecto, el principal). */
  environmentId: z.uuid({ message: 'Tema no válido' }).optional(),
  /** Temas: el nombre del tema nuevo (por defecto, el del recurso). */
  environmentName: z.string().trim().min(1).max(60, 'Como mucho 60 caracteres').optional(),
});

export const reportSchema = z.object({ reason: z.string().trim().min(3, 'Cuenta brevemente qué pasa').max(1000) });
export const reviewSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(1000).default('') });
export const versionNumberSchema = z.coerce.number().int().min(1).optional();
/** Comparar versiones: ?desde=n&hasta=m (sin hasta, la última; sin desde, la anterior a hasta). */
export const diffQuerySchema = z
  .object({ desde: z.coerce.number().int().min(1).optional(), hasta: z.coerce.number().int().min(1).optional() })
  .refine((query) => query.desde === undefined || query.hasta === undefined || query.desde !== query.hasta, {
    message: 'Elige dos versiones distintas',
  });
export const ownerListSchema = z.object({
  estado: z.enum(['activo', 'retirado', 'bloqueado']).optional(),
  buscar: z.string().trim().max(100).optional(),
});
export const reportStatusSchema = z.enum(['abierto', 'cerrado']).default('abierto');

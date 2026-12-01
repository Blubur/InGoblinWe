import { z } from 'zod';
import { CUSTOMIZATION_LIMITS, isValidCustomizationPath } from '@goblins/database';

export const filePathSchema = z
  .string()
  .trim()
  .refine(isValidCustomizationPath, {
    message:
      'Ruta no válida: debe empezar por templates/, styles/, scripts/, config/, pages/ o icons/, usar solo letras, números, - _ y . y terminar en .html, .css, .scss, .js, .json, .md, .svg o .txt',
  });

const content = z.string().max(CUSTOMIZATION_LIMITS.maxFileChars, `Máximo ${CUSTOMIZATION_LIMITS.maxFileChars} caracteres`);

export const createFileSchema = z.object({ path: filePathSchema, content: content.optional() });

export const saveFileSchema = z.object({
  content,
  /** Versión sobre la que se editó: si alguien guardó entre medias, 409. */
  baseVersion: z.number().int().min(1).optional(),
});

export const moveFileSchema = z.object({ path: filePathSchema });

export const versionSchema = z.coerce.number().int().min(1, 'Versión no válida');

export const importSchema = z.object({
  files: z
    .array(z.object({ path: filePathSchema, content }))
    .min(1, 'No hay archivos que importar')
    .max(CUSTOMIZATION_LIMITS.maxFiles, `Como mucho ${CUSTOMIZATION_LIMITS.maxFiles} archivos`),
});

/** Nombre de una página propia (/p/<nombre>, con subcarpetas): letras, números, - y _. */
export const pageSlugSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/, 'Nombre de página no válido');

/** Entorno de pruebas: nombre (1-60) y, al crearlo, de cuál se copia (por defecto, el principal). */
const environmentName = z
  .string()
  .trim()
  .min(1, 'El nombre es obligatorio')
  .max(60, 'Máximo 60 caracteres');

export const createEnvironmentSchema = z.object({
  name: environmentName,
  copyFrom: z.uuid({ message: 'Entorno de origen no válido' }).optional(),
});

export const renameEnvironmentSchema = z.object({ name: environmentName });

/** ?entorno=<id> en las rutas de archivos, vista previa y publicar (sin él, el principal). */
export const environmentQuerySchema = z.uuid({ message: 'Entorno no válido' }).optional();

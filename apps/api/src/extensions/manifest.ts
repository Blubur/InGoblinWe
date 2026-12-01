/**
 * Paquetes de extensión (documento unificado 14): qué es un paquete válido, qué permisos puede
 * pedir y cómo se validan y conservan sus ajustes. Lógica pura (sin base de datos) para probarla.
 *
 * Un paquete es como una exportación de la personalización:
 *   { "format": "goblins-extension", "version": 1, "files": [{ "path": "manifest.json", "content": "…" }, …] }
 *
 * Archivos:
 *   manifest.json        obligatorio (ver manifestSchema)
 *   scripts/<nombre>.js  corren en un iframe aislado, con la API `goblins` limitada a sus permisos
 *   styles/<nombre>.css  CSS para las páginas del foro (pide el permiso pagina.estilos)
 *   html/<nombre>.html   trozos de HTML que el script recibe en goblins.html.<nombre>
 *   paginas/<nombre>.html contenido inicial de una página propia (/x/<id>/<nombre>), ya limpio
 *   README.md            explicación para quien la instala
 */
import { z } from 'zod';
import { EXTENSION_LIMITS, type ExtensionFile, type ExtensionSettings } from '@goblins/database';
import { isBuiltInIcon } from '../customization/icons';

/** Lo que una extensión puede pedir. Sin permisos, sus scripts corren pero no tocan la página. */
export const EXTENSION_PERMISSIONS = {
  'pagina.zonas': 'Rellenar sus zonas en las páginas (<div data-goblins-zona="identificador…">); el HTML se limpia',
  'pagina.estilos': 'Añadir CSS a las páginas del foro',
  'pagina.clases': 'Poner y quitar clases CSS en elementos de la página',
  'pagina.acciones': 'Enterarse de los clics en elementos con data-goblins-accion="identificador:…"',
  'pagina.navegacion': 'Saber en qué página está quien mira',
  'usuario.basico': 'Ver el id y el nombre de quien mira, y si es administrador',
  'datos.comunidad': 'Guardar datos de la comunidad: los leen todos los miembros y solo los escribe quien gestiona las extensiones',
  'datos.miembros': 'Guardar datos de cada miembro (los escribe cada uno; los demás miembros los pueden ver)',
} as const;

export type ExtensionPermission = keyof typeof EXTENSION_PERMISSIONS;

export const EXTENSION_KEY = /^[a-z][a-z0-9_]{1,39}$/;
/** Clave de un dato guardado por una extensión. */
export const DATA_KEY = /^[A-Za-z0-9_.:-]{1,100}$/;
const SETTING_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,30})?$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const FILE_PATH =
  /^(?:manifest\.json|README\.md|scripts\/[a-z0-9_-]{1,60}\.js|styles\/[a-z0-9_-]{1,60}\.css|html\/[a-z0-9_-]{1,60}\.html|paginas\/[a-z0-9_-]{1,30}\.html)$/;
/** Nombre de una página propia de una extensión (/x/<id>/<nombre>). */
export const PAGE_NAME = /^[a-z0-9_-]{1,30}$/;

export const SETTING_TYPES = ['texto', 'texto_largo', 'numero', 'si_no', 'opcion', 'color'] as const;
export type SettingType = (typeof SETTING_TYPES)[number];

const settingSchema = z
  .object({
    clave: z.string().regex(SETTING_KEY, 'clave: minúsculas, números y _ (empieza por letra)'),
    etiqueta: z.string().trim().min(1).max(80),
    tipo: z.enum(SETTING_TYPES, { message: `tipo: ${SETTING_TYPES.join(', ')}` }),
    ayuda: z.string().max(300).optional(),
    defecto: z.union([z.string().max(5000), z.number(), z.boolean()]).optional(),
    /** Para «opcion»: valores posibles (texto, o { valor, etiqueta }). */
    opciones: z
      .array(z.union([z.string().min(1).max(80), z.object({ valor: z.string().min(1).max(80), etiqueta: z.string().min(1).max(80) })]))
      .max(50)
      .optional(),
    /** Para «numero». */
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .strict();

export type SettingDefinition = z.infer<typeof settingSchema>;

export const manifestSchema = z
  .object({
    id: z.string().regex(EXTENSION_KEY, 'id: minúsculas, números y _, de 2 a 40 (empieza por letra)'),
    nombre: z.string().trim().min(1, 'nombre: obligatorio').max(80),
    version: z.string().regex(VERSION, 'version: como 1.0.0'),
    descripcion: z.string().max(500).default(''),
    autor: z.string().max(80).default(''),
    icono: z
      .string()
      .refine(isBuiltInIcon, 'icono: un icono de Goblins (nombre de Lucide o alias en español)')
      .optional(),
    permisos: z
      .array(z.enum(Object.keys(EXTENSION_PERMISSIONS) as [ExtensionPermission, ...ExtensionPermission[]], { message: 'permiso desconocido' }))
      .max(20)
      .default([]),
    ajustes: z.array(settingSchema).max(30).default([]),
    /** Zonas que rellena, para que el panel enseñe dónde colocarlas. */
    zonas: z
      .array(z.object({ nombre: z.string().regex(/^[a-z0-9_-]{1,50}$/), descripcion: z.string().max(200).default('') }).strict())
      .max(20)
      .default([]),
    /**
     * Páginas propias: /x/<id>/<nombre>. Su contenido es la zona «<id>-pagina-<nombre>» (la rellena
     * el script) y, mientras, paginas/<nombre>.html. Con menu, salen en la navegación del foro.
     */
    paginas: z
      .array(
        z
          .object({
            nombre: z.string().regex(PAGE_NAME, 'nombre de página: minúsculas, números, - y _ (hasta 30)'),
            titulo: z.string().trim().min(1).max(80),
            menu: z.boolean().default(false),
          })
          .strict(),
      )
      .max(10)
      .default([]),
  })
  .strict();

/** Zona del contenido de una página propia. */
export function pageZone(key: string, page: string): string {
  return `${key}-pagina-${page}`;
}

export type ExtensionManifest = z.infer<typeof manifestSchema>;

export const packageSchema = z.object({
  format: z.literal('goblins-extension', { message: 'No es un paquete de extensión de Goblins (format: "goblins-extension")' }),
  version: z.literal(1, { message: 'Versión de paquete no compatible' }),
  files: z
    .array(z.object({ path: z.string().max(200), content: z.string().max(EXTENSION_LIMITS.maxFileChars) }))
    .min(1)
    .max(EXTENSION_LIMITS.maxFiles, `Como mucho ${EXTENSION_LIMITS.maxFiles} archivos`),
});

export type ExtensionPackage = z.infer<typeof packageSchema>;

export interface ParsedExtension {
  manifest: ExtensionManifest;
  files: ExtensionFile[];
}

export type ParseResult = { ok: true; extension: ParsedExtension } | { ok: false; problems: string[] };

/** Si una zona pertenece a la extensión: su id, o su id seguido de - o _ y más. */
export function ownsZone(key: string, zone: string): boolean {
  return zone === key || zone.startsWith(`${key}-`) || zone.startsWith(`${key}_`);
}

function issues(error: z.ZodError, prefix: string): string[] {
  return error.issues.map((issue) => `${prefix}${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`);
}

/** Comprueba un valor de ajuste contra su definición; devuelve el valor (normalizado) o null. */
export function checkSettingValue(setting: SettingDefinition, value: unknown): string | number | boolean | null {
  switch (setting.tipo) {
    case 'texto':
      return typeof value === 'string' && value.length <= 500 ? value : null;
    case 'texto_largo':
      return typeof value === 'string' && value.length <= 5000 ? value : null;
    case 'numero': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      if (setting.min !== undefined && value < setting.min) return null;
      if (setting.max !== undefined && value > setting.max) return null;
      return value;
    }
    case 'si_no':
      return typeof value === 'boolean' ? value : null;
    case 'opcion':
      return typeof value === 'string' && optionValues(setting).includes(value) ? value : null;
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : null;
  }
}

export function optionValues(setting: SettingDefinition): string[] {
  return (setting.opciones ?? []).map((option) => (typeof option === 'string' ? option : option.valor));
}

/** Valor por defecto de un ajuste (el del manifiesto o el natural de su tipo). */
export function defaultValue(setting: SettingDefinition): string | number | boolean {
  if (setting.defecto !== undefined) {
    const value = checkSettingValue(setting, setting.defecto);
    if (value !== null) return value;
  }
  switch (setting.tipo) {
    case 'texto':
    case 'texto_largo':
      return '';
    case 'numero':
      return setting.min !== undefined && setting.min > 0 ? setting.min : setting.max !== undefined && setting.max < 0 ? setting.max : 0;
    case 'si_no':
      return false;
    case 'opcion':
      return optionValues(setting)[0] ?? '';
    case 'color':
      return '#000000';
  }
}

/** Problemas de las definiciones de ajustes que zod no ve (claves repetidas, opciones, defectos). */
function checkSettingDefinitions(settings: SettingDefinition[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const setting of settings) {
    if (seen.has(setting.clave)) problems.push(`manifest.json ajustes: la clave «${setting.clave}» está repetida`);
    seen.add(setting.clave);
    if (setting.tipo === 'opcion' && optionValues(setting).length === 0) {
      problems.push(`manifest.json ajustes.${setting.clave}: un ajuste de tipo opcion necesita opciones`);
    }
    if (setting.min !== undefined && setting.max !== undefined && setting.min > setting.max) {
      problems.push(`manifest.json ajustes.${setting.clave}: min es mayor que max`);
    }
    if (setting.defecto !== undefined && checkSettingValue(setting, setting.defecto) === null) {
      problems.push(`manifest.json ajustes.${setting.clave}: el valor por defecto no vale para un ajuste de tipo ${setting.tipo}`);
    }
  }
  return problems;
}

/** Valida un paquete completo: formato, rutas, tamaños, manifiesto y coherencia con sus permisos. */
export function parsePackage(input: unknown): ParseResult {
  const envelope = packageSchema.safeParse(input);
  if (!envelope.success) return { ok: false, problems: issues(envelope.error, '') };
  const problems: string[] = [];
  const files: ExtensionFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of envelope.data.files) {
    if (!FILE_PATH.test(file.path)) {
      problems.push(
        `${file.path}: ruta no válida (manifest.json, README.md, scripts/<nombre>.js, styles/<nombre>.css, html/<nombre>.html o paginas/<nombre>.html; nombres en minúsculas)`,
      );
      continue;
    }
    if (seen.has(file.path)) {
      problems.push(`${file.path}: está repetido`);
      continue;
    }
    seen.add(file.path);
    total += file.content.length;
    files.push({ path: file.path, content: file.content });
  }
  if (total > EXTENSION_LIMITS.maxTotalChars) {
    problems.push(`Demasiado grande: como mucho ${EXTENSION_LIMITS.maxTotalChars.toLocaleString('es-ES')} caracteres entre todos los archivos`);
  }
  const manifestFile = files.find((file) => file.path === 'manifest.json');
  if (!manifestFile) return { ok: false, problems: [...problems, 'Falta manifest.json'] };
  let raw: unknown;
  try {
    raw = JSON.parse(manifestFile.content);
  } catch (error) {
    return { ok: false, problems: [...problems, `manifest.json: JSON no válido (${error instanceof Error ? error.message : String(error)})`] };
  }
  const manifest = manifestSchema.safeParse(raw);
  if (!manifest.success) return { ok: false, problems: [...problems, ...issues(manifest.error, 'manifest.json ')] };
  const m = manifest.data;
  problems.push(...checkSettingDefinitions(m.ajustes));
  if (new Set(m.permisos).size !== m.permisos.length) problems.push('manifest.json permisos: hay permisos repetidos');
  for (const zone of m.zonas) {
    if (!ownsZone(m.id, zone.nombre)) {
      problems.push(`manifest.json zonas: «${zone.nombre}» debe empezar por el id de la extensión («${m.id}» o «${m.id}-…»)`);
    }
  }
  if (files.some((file) => file.path.startsWith('styles/')) && !m.permisos.includes('pagina.estilos')) {
    problems.push('Lleva CSS (styles/) pero no pide el permiso pagina.estilos');
  }
  if (m.zonas.length > 0 && !m.permisos.includes('pagina.zonas')) problems.push('Declara zonas pero no pide el permiso pagina.zonas');
  const pageNames = new Set<string>();
  for (const page of m.paginas) {
    if (pageNames.has(page.nombre)) problems.push(`manifest.json paginas: «${page.nombre}» está repetida`);
    pageNames.add(page.nombre);
  }
  for (const file of files) {
    const page = /^paginas\/(.+)\.html$/.exec(file.path)?.[1];
    if (page && !pageNames.has(page)) problems.push(`${file.path}: no hay ninguna página «${page}» en manifest.json paginas`);
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, extension: { manifest: m, files } };
}

/**
 * Ajustes al instalar o actualizar: los valores anteriores que sigan valiendo para la nueva
 * definición se conservan; los demás toman su valor por defecto; las claves que ya no existen se
 * quitan.
 */
export function mergeSettings(definitions: SettingDefinition[], previous: ExtensionSettings = {}): ExtensionSettings {
  const result: ExtensionSettings = {};
  for (const setting of definitions) {
    const kept = Object.hasOwn(previous, setting.clave) ? checkSettingValue(setting, previous[setting.clave]) : null;
    result[setting.clave] = kept ?? defaultValue(setting);
  }
  return result;
}

/** Valida un cambio de ajustes (solo claves conocidas, cada valor de su tipo). */
export function applySettings(
  definitions: SettingDefinition[],
  current: ExtensionSettings,
  changes: Record<string, unknown>,
): { ok: true; settings: ExtensionSettings } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const next = mergeSettings(definitions, current);
  for (const [key, value] of Object.entries(changes)) {
    const setting = definitions.find((definition) => definition.clave === key);
    if (!setting) {
      problems.push(`${key}: esta extensión no tiene ese ajuste`);
      continue;
    }
    const checked = checkSettingValue(setting, value);
    if (checked === null) problems.push(`${setting.etiqueta}: valor no válido para un ajuste de tipo ${setting.tipo}`);
    else next[key] = checked;
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, settings: next };
}

/** Permisos que pide la versión nueva y no pedía la anterior. */
export function newPermissions(previous: readonly string[], next: readonly string[]): string[] {
  return next.filter((permission) => !previous.includes(permission));
}

/** -1, 0 o 1 comparando dos versiones x.y.z (lo que va tras - o + no cuenta). */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) => version.split(/[-+]/)[0]!.split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

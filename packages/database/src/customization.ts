import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

/** Límites del espacio de personalización de cada comunidad. */
export const CUSTOMIZATION_LIMITS = {
  /** Archivos por comunidad. */
  maxFiles: 300,
  /** Caracteres por archivo (como el CHECK de la migración 0019). */
  maxFileChars: 500_000,
  /** Caracteres entre todos los archivos de la comunidad. */
  maxTotalChars: 5_000_000,
  /** Versiones que se guardan de cada archivo (las más recientes). */
  keepVersions: 50,
} as const;

/** Carpetas de primer nivel y extensiones permitidas. */
export const CUSTOMIZATION_FOLDERS = ['templates', 'styles', 'scripts', 'config', 'pages', 'icons'] as const;
export const CUSTOMIZATION_EXTENSIONS = ['html', 'css', 'scss', 'js', 'json', 'md', 'svg', 'txt'] as const;

const PATH_PATTERN = new RegExp(
  `^(${CUSTOMIZATION_FOLDERS.join('|')})(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\\.(${CUSTOMIZATION_EXTENSIONS.join('|')})$`,
);

/** Si una ruta es válida para un archivo de personalización (igual que el CHECK de la migración). */
export function isValidCustomizationPath(path: string): boolean {
  return path.length >= 3 && path.length <= 200 && PATH_PATTERN.test(path) && !path.includes('..');
}

export interface CustomizationFileSummary {
  id: string;
  /** Entorno al que pertenece. */
  environmentId: string;
  path: string;
  /** Caracteres del contenido. */
  size: number;
  version: number;
  updatedAt: Date;
  updatedByName: string | null;
}

export interface CustomizationFile extends CustomizationFileSummary {
  content: string;
}

export interface CustomizationVersion {
  version: number;
  size: number;
  note: string;
  createdAt: Date;
  createdByName: string | null;
}

export type SaveFileResult =
  | { ok: true; file: CustomizationFile }
  | { ok: false; reason: 'not_found' | 'duplicate' | 'too_many' | 'too_large' | 'conflict'; currentVersion?: number };

const SUMMARY = `f.id, f.environment_id AS "environmentId", f.path, char_length(f.content)::int AS size, f.version, f.updated_at AS "updatedAt",
  u.display_name AS "updatedByName"`;

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

/** Abortar una transacción con un motivo conocido. */
class Abort extends Error {
  constructor(readonly reason: Exclude<SaveFileResult, { ok: true }>['reason'], readonly currentVersion?: number) {
    super(reason);
  }
}

async function usage(db: Queryable, communityId: string, exceptId?: string): Promise<{ files: number; chars: number }> {
  const result = await db.query<{ files: number; chars: number }>(
    `SELECT count(*)::int AS files, COALESCE(sum(char_length(content)), 0)::bigint::float8 AS chars
       FROM customization_files WHERE community_id = $1 AND ($2::uuid IS NULL OR id <> $2)`,
    [communityId, exceptId ?? null],
  );
  return { files: result.rows[0]?.files ?? 0, chars: Number(result.rows[0]?.chars ?? 0) };
}

/** Uso del espacio de la comunidad (para mostrarlo en el panel). */
export async function customizationUsage(db: Queryable, communityId: string): Promise<{ files: number; chars: number }> {
  return usage(db, communityId);
}

/** El entorno pedido o, sin él, el principal de la comunidad (SQL: $1 comunidad, $N entorno o null). */
const ENVIRONMENT = (param: string) =>
  `COALESCE(${param}::uuid, (SELECT id FROM customization_environments WHERE community_id = $1 AND is_main))`;

/** Archivos de un entorno (por defecto, el principal). */
export async function listCustomizationFiles(
  db: Queryable,
  communityId: string,
  environmentId?: string,
): Promise<CustomizationFileSummary[]> {
  const result = await db.query<CustomizationFileSummary>(
    `SELECT ${SUMMARY} FROM customization_files f LEFT JOIN users u ON u.id = f.updated_by
      WHERE f.community_id = $1 AND f.environment_id = ${ENVIRONMENT('$2')} ORDER BY lower(f.path)`,
    [communityId, environmentId ?? null],
  );
  return result.rows;
}

export async function findCustomizationFile(db: Queryable, communityId: string, id: string): Promise<CustomizationFile | null> {
  const result = await db.query<CustomizationFile>(
    `SELECT ${SUMMARY}, f.content FROM customization_files f LEFT JOIN users u ON u.id = f.updated_by
      WHERE f.community_id = $1 AND f.id = $2`,
    [communityId, id],
  );
  return result.rows[0] ?? null;
}

/** Todos los archivos de un entorno con su contenido (para exportar y compilar). */
export async function listCustomizationFilesWithContent(
  db: Queryable,
  communityId: string,
  environmentId?: string,
): Promise<{ path: string; content: string }[]> {
  const result = await db.query<{ path: string; content: string }>(
    `SELECT path, content FROM customization_files
      WHERE community_id = $1 AND environment_id = ${ENVIRONMENT('$2')} ORDER BY lower(path)`,
    [communityId, environmentId ?? null],
  );
  return result.rows;
}

async function trimVersions(db: Queryable, communityId: string, fileId: string): Promise<void> {
  await db.query(
    `DELETE FROM customization_file_versions
      WHERE community_id = $1 AND file_id = $2
        AND version <= (SELECT max(version) FROM customization_file_versions WHERE community_id = $1 AND file_id = $2) - $3`,
    [communityId, fileId, CUSTOMIZATION_LIMITS.keepVersions],
  );
}

/** Crea un archivo con su primera versión, respetando los límites de la comunidad (entre todos sus entornos). */
export async function createCustomizationFile(
  pool: Pool,
  communityId: string,
  input: { path: string; content?: string; userId: string; note?: string; environmentId?: string },
): Promise<SaveFileResult> {
  const content = input.content ?? '';
  if (content.length > CUSTOMIZATION_LIMITS.maxFileChars) return { ok: false, reason: 'too_large' };
  try {
    const id = await withTransaction(pool, async (client) => {
      // Bloquea a la comunidad para que dos altas a la vez no se salten los límites.
      await client.query(`SELECT 1 FROM communities WHERE id = $1 FOR UPDATE`, [communityId]);
      const used = await usage(client, communityId);
      if (used.files >= CUSTOMIZATION_LIMITS.maxFiles) throw new Abort('too_many');
      if (used.chars + content.length > CUSTOMIZATION_LIMITS.maxTotalChars) throw new Abort('too_large');
      const environmentId = input.environmentId ?? (await ensureMainEnvironment(client, communityId));
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO customization_files (community_id, environment_id, path, content, updated_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [communityId, environmentId, input.path, content, input.userId],
      );
      const fileId = inserted.rows[0]!.id;
      await client.query(
        `INSERT INTO customization_file_versions (community_id, file_id, version, content, note, created_by)
         VALUES ($1, $2, 1, $3, $4, $5)`,
        [communityId, fileId, content, input.note ?? '', input.userId],
      );
      return fileId;
    });
    return { ok: true, file: (await findCustomizationFile(pool, communityId, id))! };
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason };
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

/**
 * Guarda un contenido nuevo (una versión más). Con baseVersion, si alguien guardó entre medias
 * responde conflict con la versión actual, para no pisar su cambio sin avisar.
 */
export async function saveCustomizationFile(
  pool: Pool,
  communityId: string,
  id: string,
  input: { content: string; userId: string; baseVersion?: number; note?: string },
): Promise<SaveFileResult> {
  if (input.content.length > CUSTOMIZATION_LIMITS.maxFileChars) return { ok: false, reason: 'too_large' };
  try {
    await withTransaction(pool, async (client) => {
      const current = await client.query<{ version: number; content: string }>(
        `SELECT version, content FROM customization_files WHERE community_id = $1 AND id = $2 FOR UPDATE`,
        [communityId, id],
      );
      const row = current.rows[0];
      if (!row) throw new Abort('not_found');
      if (input.baseVersion !== undefined && input.baseVersion !== row.version) throw new Abort('conflict', row.version);
      if (row.content === input.content && !input.note) return; // Nada cambia: no se crea versión.
      const used = await usage(client, communityId, id);
      if (used.chars + input.content.length > CUSTOMIZATION_LIMITS.maxTotalChars) throw new Abort('too_large');
      const version = row.version + 1;
      await client.query(
        `UPDATE customization_files SET content = $3, version = $4, updated_at = now(), updated_by = $5
          WHERE community_id = $1 AND id = $2`,
        [communityId, id, input.content, version, input.userId],
      );
      await client.query(
        `INSERT INTO customization_file_versions (community_id, file_id, version, content, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [communityId, id, version, input.content, input.note ?? '', input.userId],
      );
      await trimVersions(client, communityId, id);
    });
    return { ok: true, file: (await findCustomizationFile(pool, communityId, id))! };
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason, currentVersion: error.currentVersion };
    throw error;
  }
}

/** Cambia la ruta (renombrar o mover a otra carpeta). */
export async function moveCustomizationFile(
  pool: Pool,
  communityId: string,
  id: string,
  path: string,
  userId: string,
): Promise<SaveFileResult> {
  try {
    const result = await pool.query(
      `UPDATE customization_files SET path = $3, updated_at = now(), updated_by = $4 WHERE community_id = $1 AND id = $2`,
      [communityId, id, path, userId],
    );
    if (!result.rowCount) return { ok: false, reason: 'not_found' };
    return { ok: true, file: (await findCustomizationFile(pool, communityId, id))! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function deleteCustomizationFile(db: Queryable, communityId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM customization_files WHERE community_id = $1 AND id = $2`, [communityId, id]);
  return (result.rowCount ?? 0) > 0;
}

export async function listCustomizationVersions(
  db: Queryable,
  communityId: string,
  fileId: string,
): Promise<CustomizationVersion[]> {
  const result = await db.query<CustomizationVersion>(
    `SELECT v.version, char_length(v.content)::int AS size, v.note, v.created_at AS "createdAt", u.display_name AS "createdByName"
       FROM customization_file_versions v LEFT JOIN users u ON u.id = v.created_by
      WHERE v.community_id = $1 AND v.file_id = $2
      ORDER BY v.version DESC`,
    [communityId, fileId],
  );
  return result.rows;
}

export async function findCustomizationVersion(
  db: Queryable,
  communityId: string,
  fileId: string,
  version: number,
): Promise<string | null> {
  const result = await db.query<{ content: string }>(
    `SELECT content FROM customization_file_versions WHERE community_id = $1 AND file_id = $2 AND version = $3`,
    [communityId, fileId, version],
  );
  return result.rows[0]?.content ?? null;
}

// ---------- Entornos de pruebas ----------

export interface CustomizationEnvironment {
  id: string;
  name: string;
  isMain: boolean;
  files: number;
  createdAt: Date;
}

export type EnvironmentResult =
  | { ok: true; environment: CustomizationEnvironment }
  | { ok: false; reason: 'not_found' | 'duplicate' | 'too_many' | 'too_large' | 'main' };

/** Máximo de entornos por comunidad (el principal incluido). */
export const MAX_ENVIRONMENTS = 10;

/** Crea el entorno principal si falta (comunidades nuevas) y devuelve su id. */
export async function ensureMainEnvironment(db: Queryable, communityId: string): Promise<string> {
  await db.query(
    `INSERT INTO customization_environments (community_id, name, is_main) VALUES ($1, 'Principal', true) ON CONFLICT DO NOTHING`,
    [communityId],
  );
  const result = await db.query<{ id: string }>(
    `SELECT id FROM customization_environments WHERE community_id = $1 AND is_main`,
    [communityId],
  );
  return result.rows[0]!.id;
}

const ENVIRONMENT_COLUMNS = `e.id, e.name, e.is_main AS "isMain", e.created_at AS "createdAt",
  (SELECT count(*)::int FROM customization_files f WHERE f.environment_id = e.id) AS files`;

/** Entornos de la comunidad: el principal primero y luego por nombre. */
export async function listCustomizationEnvironments(db: Queryable, communityId: string): Promise<CustomizationEnvironment[]> {
  await ensureMainEnvironment(db, communityId);
  const result = await db.query<CustomizationEnvironment>(
    `SELECT ${ENVIRONMENT_COLUMNS} FROM customization_environments e
      WHERE e.community_id = $1 ORDER BY e.is_main DESC, lower(e.name)`,
    [communityId],
  );
  return result.rows;
}

export async function findCustomizationEnvironment(
  db: Queryable,
  communityId: string,
  id: string,
): Promise<CustomizationEnvironment | null> {
  const result = await db.query<CustomizationEnvironment>(
    `SELECT ${ENVIRONMENT_COLUMNS} FROM customization_environments e WHERE e.community_id = $1 AND e.id = $2`,
    [communityId, id],
  );
  return result.rows[0] ?? null;
}

/**
 * Crea un entorno nuevo copiando todos los archivos de otro (cada copia empieza su historial en la
 * versión 1). Respeta los límites de archivos y caracteres de la comunidad.
 */
export async function createCustomizationEnvironment(
  pool: Pool,
  communityId: string,
  input: { name: string; copyFrom: string; userId: string },
): Promise<EnvironmentResult> {
  try {
    const id = await withTransaction(pool, async (client) => {
      await client.query(`SELECT 1 FROM communities WHERE id = $1 FOR UPDATE`, [communityId]);
      const source = await client.query<{ name: string; files: number; chars: number }>(
        `SELECT e.name, count(f.id)::int AS files, COALESCE(sum(char_length(f.content)), 0)::bigint::float8 AS chars
           FROM customization_environments e LEFT JOIN customization_files f ON f.environment_id = e.id
          WHERE e.community_id = $1 AND e.id = $2 GROUP BY e.id`,
        [communityId, input.copyFrom],
      );
      const from = source.rows[0];
      if (!from) throw new EnvironmentAbort('not_found');
      const count = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM customization_environments WHERE community_id = $1`,
        [communityId],
      );
      if ((count.rows[0]?.n ?? 0) >= MAX_ENVIRONMENTS) throw new EnvironmentAbort('too_many');
      const used = await usage(client, communityId);
      if (used.files + from.files > CUSTOMIZATION_LIMITS.maxFiles) throw new EnvironmentAbort('too_many');
      if (used.chars + Number(from.chars) > CUSTOMIZATION_LIMITS.maxTotalChars) throw new EnvironmentAbort('too_large');
      const created = await client.query<{ id: string }>(
        `INSERT INTO customization_environments (community_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`,
        [communityId, input.name, input.userId],
      );
      const environmentId = created.rows[0]!.id;
      await client.query(
        `INSERT INTO customization_files (community_id, environment_id, path, content, updated_by)
         SELECT community_id, $3, path, content, $4 FROM customization_files WHERE community_id = $1 AND environment_id = $2`,
        [communityId, input.copyFrom, environmentId, input.userId],
      );
      await client.query(
        `INSERT INTO customization_file_versions (community_id, file_id, version, content, note, created_by)
         SELECT community_id, id, 1, content, $3, $4 FROM customization_files WHERE community_id = $1 AND environment_id = $2`,
        [communityId, environmentId, `Copia de «${from.name}»`.slice(0, 200), input.userId],
      );
      return environmentId;
    });
    return { ok: true, environment: (await findCustomizationEnvironment(pool, communityId, id))! };
  } catch (error) {
    if (error instanceof EnvironmentAbort) return { ok: false, reason: error.reason };
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function renameCustomizationEnvironment(
  db: Queryable,
  communityId: string,
  id: string,
  name: string,
): Promise<EnvironmentResult> {
  try {
    const result = await db.query(`UPDATE customization_environments SET name = $3 WHERE community_id = $1 AND id = $2`, [
      communityId,
      id,
      name,
    ]);
    if (!result.rowCount) return { ok: false, reason: 'not_found' };
    return { ok: true, environment: (await findCustomizationEnvironment(db, communityId, id))! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

/** Borra un entorno con sus archivos e historial. El principal no se puede borrar. */
export async function deleteCustomizationEnvironment(
  db: Queryable,
  communityId: string,
  id: string,
): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'main' }> {
  const found = await findCustomizationEnvironment(db, communityId, id);
  if (!found) return { ok: false, reason: 'not_found' };
  if (found.isMain) return { ok: false, reason: 'main' };
  await db.query(`DELETE FROM customization_environments WHERE community_id = $1 AND id = $2 AND NOT is_main`, [communityId, id]);
  return { ok: true };
}

class EnvironmentAbort extends Error {
  constructor(readonly reason: 'not_found' | 'too_many' | 'too_large') {
    super(reason);
  }
}

// ---------- Publicaciones (lo que ven las páginas del foro) ----------

/** Publicaciones que se guardan por comunidad (las más recientes; la activa nunca se borra). */
export const KEEP_PUBLICATIONS = 20;

/** Página propia publicada (de pages/). */
export interface PublishedPage {
  title: string;
  html: string;
}

export interface CustomizationPublication {
  id: string;
  css: string;
  js: string;
  library: string;
  /** Si las páginas del foro llevan el CSS base de Goblins (config/theme.json → cssBase). */
  baseCss: boolean;
  /** HTML de las zonas (header, footer, home, sidebar). */
  zones: Record<string, string>;
  /** Títulos de las páginas propias, por nombre (el contenido se pide aparte). */
  pageTitles: Record<string, string>;
  /** Variables propias de la comunidad (config/variables.json). */
  variables: Record<string, string | number | boolean>;
  /** Entorno del que salió (null si ya no existe). */
  environmentId: string | null;
  environmentName: string | null;
  createdAt: Date;
  createdByName: string | null;
}

export interface CustomizationPublicationSummary {
  id: string;
  library: string;
  environmentName: string | null;
  isActive: boolean;
  cssSize: number;
  jsSize: number;
  createdAt: Date;
  createdByName: string | null;
}

/** Guarda una publicación nueva y la deja activa (las anteriores pasan a inactivas). */
export async function createCustomizationPublication(
  pool: Pool,
  communityId: string,
  input: {
    css: string;
    js: string;
    library: string;
    /** Por defecto, true (con el CSS base de Goblins). */
    baseCss?: boolean;
    /** Entorno del que sale. */
    environmentId?: string;
    zones?: Record<string, string>;
    pages?: Record<string, PublishedPage>;
    variables?: Record<string, string | number | boolean>;
    userId: string;
  },
): Promise<CustomizationPublication> {
  const id = await withTransaction(pool, async (client) => {
    await client.query(`UPDATE customization_publications SET is_active = false WHERE community_id = $1 AND is_active`, [
      communityId,
    ]);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customization_publications (community_id, css, js, library, zones, pages, variables, is_active, created_by, base_css, environment_id)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, true, $8, $9, $10) RETURNING id`,
      [
        communityId,
        input.css,
        input.js,
        input.library,
        JSON.stringify(input.zones ?? {}),
        JSON.stringify(input.pages ?? {}),
        JSON.stringify(input.variables ?? {}),
        input.userId,
        input.baseCss ?? true,
        input.environmentId ?? null,
      ],
    );
    await client.query(
      `DELETE FROM customization_publications
        WHERE community_id = $1 AND NOT is_active
          AND id NOT IN (SELECT id FROM customization_publications WHERE community_id = $1
                          ORDER BY created_at DESC, id LIMIT $2)`,
      [communityId, KEEP_PUBLICATIONS],
    );
    return inserted.rows[0]!.id;
  });
  return (await findPublication(pool, communityId, id))!;
}

const PAGE_TITLES = `(SELECT COALESCE(jsonb_object_agg(e.key, e.value ->> 'title'), '{}'::jsonb) FROM jsonb_each(p.pages) AS e)`;

/** Una página propia de la publicación activa (null si no hay publicación o no existe esa página). */
export async function findPublishedPage(db: Queryable, communityId: string, slug: string): Promise<PublishedPage | null> {
  const result = await db.query<{ page: PublishedPage | null }>(
    `SELECT pages -> $2 AS page FROM customization_publications WHERE community_id = $1 AND is_active`,
    [communityId, slug],
  );
  return result.rows[0]?.page ?? null;
}

async function findPublication(db: Queryable, communityId: string, id: string): Promise<CustomizationPublication | null> {
  const result = await db.query<CustomizationPublication>(
    `SELECT p.id, p.css, p.js, p.library, p.base_css AS "baseCss", p.zones, p.variables, ${PAGE_TITLES} AS "pageTitles", p.created_at AS "createdAt", u.display_name AS "createdByName",
            p.environment_id AS "environmentId", e.name AS "environmentName"
       FROM customization_publications p LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN customization_environments e ON e.id = p.environment_id
      WHERE p.community_id = $1 AND p.id = $2`,
    [communityId, id],
  );
  return result.rows[0] ?? null;
}

/** La publicación activa de la comunidad (null si nunca se ha publicado). */
export async function findActiveCustomizationPublication(
  db: Queryable,
  communityId: string,
): Promise<CustomizationPublication | null> {
  const result = await db.query<CustomizationPublication>(
    `SELECT p.id, p.css, p.js, p.library, p.base_css AS "baseCss", p.zones, p.variables, ${PAGE_TITLES} AS "pageTitles", p.created_at AS "createdAt", u.display_name AS "createdByName",
            p.environment_id AS "environmentId", e.name AS "environmentName"
       FROM customization_publications p LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN customization_environments e ON e.id = p.environment_id
      WHERE p.community_id = $1 AND p.is_active`,
    [communityId],
  );
  return result.rows[0] ?? null;
}

export async function listCustomizationPublications(
  db: Queryable,
  communityId: string,
): Promise<CustomizationPublicationSummary[]> {
  const result = await db.query<CustomizationPublicationSummary>(
    `SELECT p.id, p.library, p.is_active AS "isActive", char_length(p.css)::int AS "cssSize", char_length(p.js)::int AS "jsSize",
            p.created_at AS "createdAt", u.display_name AS "createdByName", e.name AS "environmentName"
       FROM customization_publications p LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN customization_environments e ON e.id = p.environment_id
      WHERE p.community_id = $1
      ORDER BY p.created_at DESC, p.id`,
    [communityId],
  );
  return result.rows;
}

/** Vuelve a una publicación anterior (o la deja activa). false si no existe. */
export async function activateCustomizationPublication(pool: Pool, communityId: string, id: string): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    const exists = await client.query(`SELECT 1 FROM customization_publications WHERE community_id = $1 AND id = $2`, [
      communityId,
      id,
    ]);
    if (!exists.rowCount) return false;
    await client.query(`UPDATE customization_publications SET is_active = false WHERE community_id = $1 AND is_active`, [
      communityId,
    ]);
    await client.query(`UPDATE customization_publications SET is_active = true WHERE community_id = $1 AND id = $2`, [
      communityId,
      id,
    ]);
    return true;
  });
}

/** Quita la personalización del foro (ninguna publicación activa); el historial se conserva. */
export async function deactivateCustomizationPublications(db: Queryable, communityId: string): Promise<void> {
  await db.query(`UPDATE customization_publications SET is_active = false WHERE community_id = $1 AND is_active`, [communityId]);
}

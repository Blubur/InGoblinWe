import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

/** Límites de las extensiones de cada comunidad. */
export const EXTENSION_LIMITS = {
  /** Extensiones instaladas por comunidad. */
  maxExtensions: 30,
  /** Archivos por extensión. */
  maxFiles: 50,
  /** Caracteres por archivo. */
  maxFileChars: 200_000,
  /** Caracteres entre todos los archivos de una extensión. */
  maxTotalChars: 1_000_000,
} as const;

export interface ExtensionFile {
  path: string;
  content: string;
}

export type ExtensionSettings = Record<string, string | number | boolean>;

export interface CommunityExtension {
  id: string;
  /** Identificador del manifiesto (único en la comunidad). */
  key: string;
  name: string;
  version: string;
  manifest: Record<string, unknown>;
  files: ExtensionFile[];
  settings: ExtensionSettings;
  enabled: boolean;
  installedAt: Date;
  installedByName: string | null;
  updatedAt: Date;
  updatedByName: string | null;
}

const COLUMNS = `e.id, e.extension_key AS key, e.name, e.version, e.manifest, e.files, e.settings, e.enabled,
  e.installed_at AS "installedAt", iu.display_name AS "installedByName", e.updated_at AS "updatedAt", uu.display_name AS "updatedByName"`;

const FROM = `community_extensions e
  LEFT JOIN users iu ON iu.id = e.installed_by
  LEFT JOIN users uu ON uu.id = e.updated_by`;

export async function listCommunityExtensions(db: Queryable, communityId: string): Promise<CommunityExtension[]> {
  const result = await db.query<CommunityExtension>(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE e.community_id = $1 ORDER BY lower(e.name), e.extension_key`,
    [communityId],
  );
  return result.rows;
}

/** Solo las activas (para las páginas del foro). */
export async function listEnabledExtensions(db: Queryable, communityId: string): Promise<CommunityExtension[]> {
  const result = await db.query<CommunityExtension>(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE e.community_id = $1 AND e.enabled ORDER BY lower(e.name), e.extension_key`,
    [communityId],
  );
  return result.rows;
}

export async function findCommunityExtension(db: Queryable, communityId: string, key: string): Promise<CommunityExtension | null> {
  const result = await db.query<CommunityExtension>(`SELECT ${COLUMNS} FROM ${FROM} WHERE e.community_id = $1 AND e.extension_key = $2`, [
    communityId,
    key,
  ]);
  return result.rows[0] ?? null;
}

export interface ExtensionInput {
  key: string;
  name: string;
  version: string;
  manifest: Record<string, unknown>;
  files: ExtensionFile[];
  settings: ExtensionSettings;
  enabled: boolean;
  userId: string;
}

export type InstallExtensionResult = { ok: true; extension: CommunityExtension } | { ok: false; reason: 'duplicate' | 'too_many' };

/** Instala una extensión nueva (si ya hay una con el mismo identificador, duplicate). */
export async function installCommunityExtension(db: Queryable, communityId: string, input: ExtensionInput): Promise<InstallExtensionResult> {
  try {
    // El límite va en el mismo INSERT: no se pasa aunque instalen dos a la vez (casi).
    const result = await db.query<{ id: string }>(
      `INSERT INTO community_extensions (community_id, extension_key, name, version, manifest, files, settings, enabled, installed_by, updated_by)
       SELECT $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $9
        WHERE (SELECT count(*) FROM community_extensions WHERE community_id = $1) < $10
       RETURNING id`,
      [
        communityId,
        input.key,
        input.name,
        input.version,
        JSON.stringify(input.manifest),
        JSON.stringify(input.files),
        JSON.stringify(input.settings),
        input.enabled,
        input.userId,
        EXTENSION_LIMITS.maxExtensions,
      ],
    );
    if (result.rowCount === 0) return { ok: false, reason: 'too_many' };
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION) {
      return { ok: false, reason: 'duplicate' };
    }
    throw error;
  }
  return { ok: true, extension: (await findCommunityExtension(db, communityId, input.key))! };
}

/** Sustituye el paquete de una extensión instalada (actualizar); devuelve null si no existe. */
export async function replaceCommunityExtension(db: Queryable, communityId: string, input: ExtensionInput): Promise<CommunityExtension | null> {
  const result = await db.query(
    `UPDATE community_extensions
        SET name = $3, version = $4, manifest = $5::jsonb, files = $6::jsonb, settings = $7::jsonb, enabled = $8,
            updated_by = $9, updated_at = now()
      WHERE community_id = $1 AND extension_key = $2`,
    [
      communityId,
      input.key,
      input.name,
      input.version,
      JSON.stringify(input.manifest),
      JSON.stringify(input.files),
      JSON.stringify(input.settings),
      input.enabled,
      input.userId,
    ],
  );
  if (result.rowCount === 0) return null;
  return findCommunityExtension(db, communityId, input.key);
}

/** Activa o desactiva, o cambia los ajustes. null si no existe. */
export async function updateCommunityExtension(
  db: Queryable,
  communityId: string,
  key: string,
  changes: { enabled?: boolean; settings?: ExtensionSettings; userId: string },
): Promise<CommunityExtension | null> {
  const result = await db.query(
    `UPDATE community_extensions
        SET enabled = COALESCE($3, enabled), settings = COALESCE($4::jsonb, settings), updated_by = $5, updated_at = now()
      WHERE community_id = $1 AND extension_key = $2`,
    [communityId, key, changes.enabled ?? null, changes.settings ? JSON.stringify(changes.settings) : null, changes.userId],
  );
  if (result.rowCount === 0) return null;
  return findCommunityExtension(db, communityId, key);
}

export async function deleteCommunityExtension(db: Queryable, communityId: string, key: string): Promise<boolean> {
  const result = await db.query('DELETE FROM community_extensions WHERE community_id = $1 AND extension_key = $2', [communityId, key]);
  return (result.rowCount ?? 0) > 0;
}

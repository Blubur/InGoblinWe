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

// ---------- Datos de las extensiones ----------

/** Límites de los datos de cada extensión. */
export const EXTENSION_DATA_LIMITS = {
  /** Caracteres de un valor (en JSON). */
  maxValueChars: 10_000,
  /** Entradas de la comunidad por extensión. */
  maxCommunityEntries: 2_000,
  /** Entradas de cada miembro por extensión. */
  maxMemberEntries: 200,
  /** Entradas que devuelve una lista. */
  maxList: 500,
} as const;

export interface ExtensionDataEntry {
  key: string;
  value: unknown;
  updatedAt: Date;
}

export interface MemberDataEntry extends ExtensionDataEntry {
  userId: string;
  userName: string;
}

/** Un valor: de la comunidad (userId null) o de un miembro. */
export async function getExtensionData(
  db: Queryable,
  communityId: string,
  extensionKey: string,
  userId: string | null,
  key: string,
): Promise<ExtensionDataEntry | null> {
  const result = await db.query<ExtensionDataEntry>(
    `SELECT data_key AS key, value, updated_at AS "updatedAt" FROM extension_data
      WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3 AND data_key = $4`,
    [communityId, extensionKey, userId, key],
  );
  return result.rows[0] ?? null;
}

/** Valores cuya clave empieza por prefix (de la comunidad o de un miembro), por clave. */
export async function listExtensionData(
  db: Queryable,
  communityId: string,
  extensionKey: string,
  userId: string | null,
  prefix = '',
): Promise<ExtensionDataEntry[]> {
  const result = await db.query<ExtensionDataEntry>(
    `SELECT data_key AS key, value, updated_at AS "updatedAt" FROM extension_data
      WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3 AND starts_with(data_key, $4)
      ORDER BY data_key LIMIT $5`,
    [communityId, extensionKey, userId, prefix, EXTENSION_DATA_LIMITS.maxList],
  );
  return result.rows;
}

/** El valor de una clave de todos los miembros que la tienen (los más recientes primero). */
export async function listMembersExtensionData(
  db: Queryable,
  communityId: string,
  extensionKey: string,
  key: string,
): Promise<MemberDataEntry[]> {
  const result = await db.query<MemberDataEntry>(
    `SELECT d.data_key AS key, d.value, d.updated_at AS "updatedAt", d.user_id AS "userId", u.display_name AS "userName"
       FROM extension_data d JOIN users u ON u.id = d.user_id
      WHERE d.community_id = $1 AND d.extension_key = $2 AND d.user_id IS NOT NULL AND d.data_key = $3
      ORDER BY d.updated_at DESC LIMIT $4`,
    [communityId, extensionKey, key, EXTENSION_DATA_LIMITS.maxList],
  );
  return result.rows;
}

export type SetExtensionDataResult = { ok: true } | { ok: false; reason: 'too_large' | 'too_many' | 'not_installed' };

/** Guarda (crea o sustituye) un valor, respetando los límites. */
export async function setExtensionData(
  db: Queryable,
  communityId: string,
  extensionKey: string,
  userId: string | null,
  key: string,
  value: unknown,
  updatedBy: string,
): Promise<SetExtensionDataResult> {
  const json = JSON.stringify(value ?? null);
  if (json.length > EXTENSION_DATA_LIMITS.maxValueChars) return { ok: false, reason: 'too_large' };
  const limit = userId ? EXTENSION_DATA_LIMITS.maxMemberEntries : EXTENSION_DATA_LIMITS.maxCommunityEntries;
  // Primero, sustituir si ya existe; si no, crear solo si cabe.
  const updated = await db.query(
    `UPDATE extension_data SET value = $5::jsonb, updated_at = now(), updated_by = $6
      WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3 AND data_key = $4`,
    [communityId, extensionKey, userId, key, json, updatedBy],
  );
  if ((updated.rowCount ?? 0) > 0) return { ok: true };
  try {
    const inserted = await db.query(
      `INSERT INTO extension_data (community_id, extension_key, user_id, data_key, value, updated_by)
       SELECT $1, $2, $3, $4, $5::jsonb, $6
        WHERE (SELECT count(*) FROM extension_data
                WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3) < $7`,
      [communityId, extensionKey, userId, key, json, updatedBy, limit],
    );
    if ((inserted.rowCount ?? 0) === 0) return { ok: false, reason: 'too_many' };
  } catch (error) {
    const code = typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
    if (code === UNIQUE_VIOLATION) {
      // Lo creó otra petición a la vez: se sustituye.
      await db.query(
        `UPDATE extension_data SET value = $5::jsonb, updated_at = now(), updated_by = $6
          WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3 AND data_key = $4`,
        [communityId, extensionKey, userId, key, json, updatedBy],
      );
      return { ok: true };
    }
    if (code === '23503') return { ok: false, reason: 'not_installed' };
    throw error;
  }
  return { ok: true };
}

export async function deleteExtensionData(
  db: Queryable,
  communityId: string,
  extensionKey: string,
  userId: string | null,
  key: string,
): Promise<boolean> {
  const result = await db.query(
    `DELETE FROM extension_data WHERE community_id = $1 AND extension_key = $2 AND user_id IS NOT DISTINCT FROM $3 AND data_key = $4`,
    [communityId, extensionKey, userId, key],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Cuántas entradas tiene cada extensión (de la comunidad y de miembros). */
export async function countExtensionData(
  db: Queryable,
  communityId: string,
): Promise<Map<string, { community: number; members: number; chars: number }>> {
  const result = await db.query<{ key: string; community: number; members: number; chars: number }>(
    `SELECT extension_key AS key,
            count(*) FILTER (WHERE user_id IS NULL)::int AS community,
            count(*) FILTER (WHERE user_id IS NOT NULL)::int AS members,
            COALESCE(sum(char_length(value::text)), 0)::bigint::float8 AS chars
       FROM extension_data WHERE community_id = $1 GROUP BY extension_key`,
    [communityId],
  );
  return new Map(result.rows.map((row) => [row.key, { community: row.community, members: row.members, chars: Number(row.chars) }]));
}

/** Borra todos los datos de una extensión (sin desinstalarla). Devuelve cuántos. */
export async function clearExtensionData(db: Queryable, communityId: string, extensionKey: string): Promise<number> {
  const result = await db.query('DELETE FROM extension_data WHERE community_id = $1 AND extension_key = $2', [communityId, extensionKey]);
  return result.rowCount ?? 0;
}

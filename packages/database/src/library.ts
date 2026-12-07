import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

/**
 * Biblioteca comunitaria (documento unificado 9, migración 0042): recursos que los administradores
 * comparten entre comunidades (temas, plantillas sueltas y extensiones), con versiones, revisión de
 * lo que lleva JavaScript, instalaciones vinculadas y reportes.
 */

export const LIBRARY_KINDS = ['tema', 'plantillas', 'iconos', 'extension'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

export type LibraryStatus = 'activo' | 'retirado' | 'bloqueado';
export type LibraryReviewStatus = 'aprobada' | 'pendiente' | 'rechazada';

export const LIBRARY_LIMITS = {
  /** Recursos por autor (entre todos sus estados). */
  maxResourcesPerAuthor: 50,
  /** Versiones por recurso. */
  maxVersions: 100,
  /** Archivos por versión (como los de una comunidad). */
  maxFiles: 300,
  /** Caracteres entre todos los archivos de una versión. */
  maxTotalChars: 3_000_000,
  /** Recursos por página del catálogo. */
  pageSize: 24,
} as const;

export interface LibraryFile {
  path: string;
  content: string;
}

export interface LibraryResource {
  id: string;
  kind: LibraryKind;
  name: string;
  summary: string;
  description: string;
  tags: string[];
  license: string;
  previewUrls: string[];
  authorUserId: string | null;
  authorName: string | null;
  originCommunityId: string | null;
  originCommunityName: string | null;
  extensionKey: string | null;
  status: LibraryStatus;
  featured: boolean;
  installCount: number;
  /** Última versión aprobada (0: ninguna). */
  latestVersion: number;
  /** Su etiqueta (1.2.0), o null. */
  latestLabel: string | null;
  /** Versiones esperando revisión. */
  pendingVersions: number;
  openReports: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LibraryVersionSummary {
  id: string;
  resourceId: string;
  number: number;
  label: string;
  changelog: string;
  size: number;
  fileCount: number;
  hasScripts: boolean;
  reviewStatus: LibraryReviewStatus;
  reviewNote: string;
  reviewedAt: Date | null;
  publishedByName: string | null;
  createdAt: Date;
}

export interface LibraryVersion extends LibraryVersionSummary {
  files: LibraryFile[];
}

const RESOURCE_COLUMNS = `r.id, r.kind, r.name, r.summary, r.description, r.tags, r.license, r.preview_urls AS "previewUrls",
  r.author_user_id AS "authorUserId", au.display_name AS "authorName",
  r.origin_community_id AS "originCommunityId", oc.name AS "originCommunityName",
  r.extension_key AS "extensionKey", r.status, r.featured, r.install_count AS "installCount",
  r.latest_version AS "latestVersion",
  (SELECT v.label FROM library_versions v WHERE v.resource_id = r.id AND v.number = r.latest_version) AS "latestLabel",
  (SELECT count(*)::int FROM library_versions v WHERE v.resource_id = r.id AND v.review_status = 'pendiente') AS "pendingVersions",
  (SELECT count(*)::int FROM library_reports p WHERE p.resource_id = r.id AND p.status = 'abierto') AS "openReports",
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

const RESOURCE_FROM = `library_resources r
  LEFT JOIN users au ON au.id = r.author_user_id
  LEFT JOIN communities oc ON oc.id = r.origin_community_id`;

const VERSION_COLUMNS = `v.id, v.resource_id AS "resourceId", v.number, v.label, v.changelog, v.size,
  jsonb_array_length(v.files) AS "fileCount", v.has_scripts AS "hasScripts", v.review_status AS "reviewStatus",
  v.review_note AS "reviewNote", v.reviewed_at AS "reviewedAt", pu.display_name AS "publishedByName", v.created_at AS "createdAt"`;

const VERSION_FROM = `library_versions v LEFT JOIN users pu ON pu.id = v.published_by`;

/** Caracteres entre todos los archivos. */
export function libraryFilesSize(files: LibraryFile[]): number {
  return files.reduce((sum, file) => sum + file.content.length, 0);
}

// ---------- Recursos ----------

export interface LibraryResourceInput {
  name: string;
  summary: string;
  description: string;
  tags: string[];
  license: string;
  previewUrls: string[];
}

export interface LibraryVersionInput {
  label: string;
  changelog: string;
  files: LibraryFile[];
  hasScripts: boolean;
  /** pendiente si hay que revisarla; si no, aprobada al momento. */
  needsReview: boolean;
  userId: string;
}

export type CreateLibraryResourceResult =
  | { ok: true; resource: LibraryResource; version: LibraryVersionSummary }
  | { ok: false; reason: 'too_many' };

/** Crea un recurso con su primera versión. */
export async function createLibraryResource(
  pool: Pool,
  input: LibraryResourceInput & { kind: LibraryKind; authorUserId: string; originCommunityId: string; extensionKey: string | null },
  version: LibraryVersionInput,
): Promise<CreateLibraryResourceResult> {
  const created = await withTransaction(pool, async (client) => {
    // Bloquea a la cuenta para que dos publicaciones a la vez no se salten el límite.
    await client.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [input.authorUserId]);
    const count = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM library_resources WHERE author_user_id = $1`, [
      input.authorUserId,
    ]);
    if (count.rows[0]!.n >= LIBRARY_LIMITS.maxResourcesPerAuthor) return null;
    const approved = !version.needsReview;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO library_resources
         (kind, name, summary, description, tags, license, preview_urls, author_user_id, origin_community_id, extension_key, latest_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        input.kind,
        input.name,
        input.summary,
        input.description,
        input.tags,
        input.license,
        input.previewUrls,
        input.authorUserId,
        input.originCommunityId,
        input.extensionKey,
        approved ? 1 : 0,
      ],
    );
    const resourceId = inserted.rows[0]!.id;
    const versionId = await insertVersion(client, resourceId, 1, version);
    return { resourceId, versionId };
  });
  if (!created) return { ok: false, reason: 'too_many' };
  const resource = (await findLibraryResource(pool, created.resourceId))!;
  const summary = (await findLibraryVersionSummary(pool, created.versionId))!;
  return { ok: true, resource, version: summary };
}

async function insertVersion(client: Queryable, resourceId: string, number: number, version: LibraryVersionInput): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO library_versions (resource_id, number, label, changelog, files, size, has_scripts, review_status, published_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      resourceId,
      number,
      version.label,
      version.changelog,
      JSON.stringify(version.files),
      libraryFilesSize(version.files),
      version.hasScripts,
      version.needsReview ? 'pendiente' : 'aprobada',
      version.userId,
    ],
  );
  return result.rows[0]!.id;
}

export type AddLibraryVersionResult =
  | { ok: true; version: LibraryVersionSummary }
  | { ok: false; reason: 'not_found' | 'too_many' | 'pending_exists' | 'blocked' };

/**
 * Versión nueva de un recurso. Solo una puede esperar revisión a la vez (la siguiente, cuando esa se
 * apruebe o se rechace). Si sale aprobada, pasa a ser la última.
 */
export async function addLibraryVersion(pool: Pool, resourceId: string, version: LibraryVersionInput): Promise<AddLibraryVersionResult> {
  const outcome = await withTransaction(pool, async (client) => {
    const resource = await client.query<{ status: LibraryStatus }>(`SELECT status FROM library_resources WHERE id = $1 FOR UPDATE`, [resourceId]);
    if (resource.rowCount === 0) return { ok: false as const, reason: 'not_found' as const };
    if (resource.rows[0]!.status === 'bloqueado') return { ok: false as const, reason: 'blocked' as const };
    const stats = await client.query<{ total: number; pending: number; last: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE review_status = 'pendiente')::int AS pending,
              coalesce(max(number), 0)::int AS last
         FROM library_versions WHERE resource_id = $1`,
      [resourceId],
    );
    const { total, pending, last } = stats.rows[0]!;
    if (total >= LIBRARY_LIMITS.maxVersions) return { ok: false as const, reason: 'too_many' as const };
    if (pending > 0 && version.needsReview) return { ok: false as const, reason: 'pending_exists' as const };
    const number = last + 1;
    const id = await insertVersion(client, resourceId, number, version);
    await client.query(
      `UPDATE library_resources
          SET latest_version = CASE WHEN $2 THEN $3 ELSE latest_version END, updated_at = now()
        WHERE id = $1`,
      [resourceId, !version.needsReview, number],
    );
    return { ok: true as const, id };
  });
  if (!outcome.ok) return { ok: false, reason: outcome.reason };
  return { ok: true, version: (await findLibraryVersionSummary(pool, outcome.id))! };
}

export async function findLibraryResource(db: Queryable, id: string): Promise<LibraryResource | null> {
  const result = await db.query<LibraryResource>(`SELECT ${RESOURCE_COLUMNS} FROM ${RESOURCE_FROM} WHERE r.id = $1`, [id]);
  return result.rows[0] ?? null;
}

export type LibrarySort = 'recientes' | 'populares' | 'nombre';

export interface ListLibraryOptions {
  kind?: LibraryKind;
  /** Busca en nombre, resumen y etiquetas. */
  search?: string;
  featured?: boolean;
  sort?: LibrarySort;
  /** Solo los de esta cuenta, en cualquier estado (sus recursos). */
  authorUserId?: string;
  /** Todos los estados (panel central). Sin esto ni authorUserId, solo lo visible en el catálogo. */
  all?: boolean;
  status?: LibraryStatus;
  limit?: number;
  offset?: number;
}

/**
 * Catálogo. Lo visible: activo y con al menos una versión aprobada. Con authorUserId, los recursos de
 * esa cuenta en cualquier estado; con all, todos (para la plataforma).
 */
export async function listLibraryResources(db: Queryable, options: ListLibraryOptions = {}): Promise<{ resources: LibraryResource[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  if (options.authorUserId) where.push(`r.author_user_id = ${add(options.authorUserId)}`);
  else if (!options.all) where.push(`r.status = 'activo' AND r.latest_version > 0`);
  if (options.status) where.push(`r.status = ${add(options.status)}`);
  if (options.kind) where.push(`r.kind = ${add(options.kind)}`);
  if (options.featured) where.push('r.featured');
  const search = options.search?.trim();
  if (search) {
    const pattern = add(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(
      `(r.name ILIKE ${pattern} OR r.summary ILIKE ${pattern} OR EXISTS (SELECT 1 FROM unnest(r.tags) t WHERE t ILIKE ${pattern}))`,
    );
  }
  const order =
    options.sort === 'populares'
      ? 'r.featured DESC, r.install_count DESC, r.updated_at DESC'
      : options.sort === 'nombre'
        ? 'lower(r.name), r.id'
        : 'r.updated_at DESC, r.id';
  const limit = Math.min(Math.max(options.limit ?? LIBRARY_LIMITS.pageSize, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    db.query<LibraryResource>(
      `SELECT ${RESOURCE_COLUMNS} FROM ${RESOURCE_FROM} ${whereSql} ORDER BY ${order} LIMIT ${add(limit)} OFFSET ${add(offset)}`,
      params,
    ),
    db.query<{ n: number }>(`SELECT count(*)::int AS n FROM library_resources r ${whereSql}`, params.slice(0, params.length - 2)),
  ]);
  return { resources: rows.rows, total: count.rows[0]!.n };
}

/** Cambia los datos descriptivos (no el tipo ni los archivos). */
export async function updateLibraryResource(db: Queryable, id: string, input: LibraryResourceInput): Promise<LibraryResource | null> {
  const result = await db.query(
    `UPDATE library_resources
        SET name = $2, summary = $3, description = $4, tags = $5, license = $6, preview_urls = $7, updated_at = now()
      WHERE id = $1`,
    [id, input.name, input.summary, input.description, input.tags, input.license, input.previewUrls],
  );
  if (result.rowCount === 0) return null;
  return findLibraryResource(db, id);
}

export async function setLibraryResourceStatus(db: Queryable, id: string, status: LibraryStatus): Promise<boolean> {
  const result = await db.query(`UPDATE library_resources SET status = $2 WHERE id = $1`, [id, status]);
  return (result.rowCount ?? 0) > 0;
}

export async function setLibraryResourceFeatured(db: Queryable, id: string, featured: boolean): Promise<boolean> {
  const result = await db.query(`UPDATE library_resources SET featured = $2 WHERE id = $1`, [id, featured]);
  return (result.rowCount ?? 0) > 0;
}

// ---------- Versiones ----------

/** Versiones de un recurso, la más nueva primero. Sin all, solo las aprobadas. */
export async function listLibraryVersions(db: Queryable, resourceId: string, all = false): Promise<LibraryVersionSummary[]> {
  const result = await db.query<LibraryVersionSummary>(
    `SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM}
      WHERE v.resource_id = $1 AND ($2 OR v.review_status = 'aprobada')
      ORDER BY v.number DESC`,
    [resourceId, all],
  );
  return result.rows;
}

export async function findLibraryVersionSummary(db: Queryable, versionId: string): Promise<LibraryVersionSummary | null> {
  const result = await db.query<LibraryVersionSummary>(`SELECT ${VERSION_COLUMNS} FROM ${VERSION_FROM} WHERE v.id = $1`, [versionId]);
  return result.rows[0] ?? null;
}

/** Una versión con sus archivos: por número, o la última aprobada si no se da. */
export async function getLibraryVersion(db: Queryable, resourceId: string, number?: number): Promise<LibraryVersion | null> {
  const result = await db.query<LibraryVersion>(
    `SELECT ${VERSION_COLUMNS}, v.files FROM ${VERSION_FROM}
       JOIN library_resources r ON r.id = v.resource_id
      WHERE v.resource_id = $1 AND v.number = coalesce($2::int, r.latest_version)`,
    [resourceId, number ?? null],
  );
  return result.rows[0] ?? null;
}

export async function getLibraryVersionById(db: Queryable, versionId: string): Promise<LibraryVersion | null> {
  const result = await db.query<LibraryVersion>(`SELECT ${VERSION_COLUMNS}, v.files FROM ${VERSION_FROM} WHERE v.id = $1`, [versionId]);
  return result.rows[0] ?? null;
}

/** Versiones esperando revisión, la más antigua primero, con el nombre y el tipo de su recurso. */
export async function listPendingLibraryVersions(
  db: Queryable,
): Promise<(LibraryVersionSummary & { resourceName: string; resourceKind: LibraryKind; authorName: string | null; paths: string[] })[]> {
  const result = await db.query<LibraryVersionSummary & { resourceName: string; resourceKind: LibraryKind; authorName: string | null; paths: string[] }>(
    `SELECT ${VERSION_COLUMNS}, r.name AS "resourceName", r.kind AS "resourceKind", au.display_name AS "authorName",
            ARRAY(SELECT f->>'path' FROM jsonb_array_elements(v.files) f) AS paths
       FROM ${VERSION_FROM}
       JOIN library_resources r ON r.id = v.resource_id
       LEFT JOIN users au ON au.id = r.author_user_id
      WHERE v.review_status = 'pendiente'
      ORDER BY v.created_at`,
  );
  return result.rows;
}

export type ReviewLibraryVersionResult = { ok: true; version: LibraryVersionSummary; resourceId: string } | { ok: false; reason: 'not_found' | 'not_pending' };

/** Aprueba o rechaza una versión pendiente. Al aprobarla, pasa a ser la última si es más nueva. */
export async function reviewLibraryVersion(
  pool: Pool,
  versionId: string,
  input: { approve: boolean; note: string; reviewerId: string },
): Promise<ReviewLibraryVersionResult> {
  const outcome = await withTransaction(pool, async (client) => {
    const found = await client.query<{ resource_id: string; number: number; review_status: LibraryReviewStatus }>(
      `SELECT resource_id, number, review_status FROM library_versions WHERE id = $1 FOR UPDATE`,
      [versionId],
    );
    const row = found.rows[0];
    if (!row) return { ok: false as const, reason: 'not_found' as const };
    if (row.review_status !== 'pendiente') return { ok: false as const, reason: 'not_pending' as const };
    await client.query(
      `UPDATE library_versions SET review_status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1`,
      [versionId, input.approve ? 'aprobada' : 'rechazada', input.note, input.reviewerId],
    );
    if (input.approve) {
      await client.query(
        `UPDATE library_resources SET latest_version = GREATEST(latest_version, $2), updated_at = now() WHERE id = $1`,
        [row.resource_id, row.number],
      );
    }
    return { ok: true as const, resourceId: row.resource_id };
  });
  if (!outcome.ok) return { ok: false, reason: outcome.reason };
  return { ok: true, version: (await findLibraryVersionSummary(pool, versionId))!, resourceId: outcome.resourceId };
}

// ---------- Instalaciones ----------

export interface LibraryInstall {
  id: string;
  resourceId: string;
  resourceName: string;
  kind: LibraryKind;
  resourceStatus: LibraryStatus;
  versionNumber: number;
  versionLabel: string | null;
  latestVersion: number;
  latestLabel: string | null;
  environmentId: string | null;
  environmentName: string | null;
  extensionKey: string | null;
  fileHashes: Record<string, string>;
  installedByName: string | null;
  installedAt: Date;
  updatedAt: Date;
}

const INSTALL_COLUMNS = `i.id, i.resource_id AS "resourceId", r.name AS "resourceName", r.kind, r.status AS "resourceStatus",
  i.version_number AS "versionNumber",
  (SELECT v.label FROM library_versions v WHERE v.resource_id = r.id AND v.number = i.version_number) AS "versionLabel",
  r.latest_version AS "latestVersion",
  (SELECT v.label FROM library_versions v WHERE v.resource_id = r.id AND v.number = r.latest_version) AS "latestLabel",
  i.environment_id AS "environmentId", ce.name AS "environmentName", i.extension_key AS "extensionKey", i.file_hashes AS "fileHashes",
  iu.display_name AS "installedByName", i.installed_at AS "installedAt", i.updated_at AS "updatedAt"`;

const INSTALL_FROM = `library_installs i
  JOIN library_resources r ON r.id = i.resource_id
  LEFT JOIN customization_environments ce ON ce.id = i.environment_id
  LEFT JOIN users iu ON iu.id = i.installed_by`;

export async function listLibraryInstalls(db: Queryable, communityId: string): Promise<LibraryInstall[]> {
  const result = await db.query<LibraryInstall>(
    `SELECT ${INSTALL_COLUMNS} FROM ${INSTALL_FROM} WHERE i.community_id = $1 ORDER BY lower(r.name), r.id`,
    [communityId],
  );
  return result.rows;
}

export async function findLibraryInstall(db: Queryable, communityId: string, resourceId: string): Promise<LibraryInstall | null> {
  const result = await db.query<LibraryInstall>(
    `SELECT ${INSTALL_COLUMNS} FROM ${INSTALL_FROM} WHERE i.community_id = $1 AND i.resource_id = $2`,
    [communityId, resourceId],
  );
  return result.rows[0] ?? null;
}

/**
 * Deja constancia de una instalación o actualización. La primera vez que una comunidad lo instala
 * suma uno al contador del recurso.
 */
export async function recordLibraryInstall(
  pool: Pool,
  input: {
    communityId: string;
    resourceId: string;
    versionNumber: number;
    environmentId: string | null;
    extensionKey: string | null;
    fileHashes: Record<string, string>;
    userId: string;
  },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const result = await client.query<{ inserted: boolean }>(
      `INSERT INTO library_installs (community_id, resource_id, version_number, environment_id, extension_key, file_hashes, installed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (community_id, resource_id) DO UPDATE
         SET version_number = EXCLUDED.version_number, environment_id = EXCLUDED.environment_id,
             extension_key = EXCLUDED.extension_key, file_hashes = EXCLUDED.file_hashes, updated_at = now()
       RETURNING (xmax = 0) AS inserted`,
      [
        input.communityId,
        input.resourceId,
        input.versionNumber,
        input.environmentId,
        input.extensionKey,
        JSON.stringify(input.fileHashes),
        input.userId,
      ],
    );
    if (result.rows[0]?.inserted) {
      await client.query(`UPDATE library_resources SET install_count = install_count + 1 WHERE id = $1`, [input.resourceId]);
    }
  });
}

/** Olvida el vínculo (la copia instalada se queda donde está). */
export async function deleteLibraryInstall(db: Queryable, communityId: string, resourceId: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM library_installs WHERE community_id = $1 AND resource_id = $2`, [communityId, resourceId]);
  return (result.rowCount ?? 0) > 0;
}

/** Cuántos recursos instalados tienen versión nueva (para avisar en el panel). */
export async function countLibraryUpdates(db: Queryable, communityId: string): Promise<number> {
  const result = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM library_installs i JOIN library_resources r ON r.id = i.resource_id
      WHERE i.community_id = $1 AND r.status = 'activo' AND r.latest_version > i.version_number`,
    [communityId],
  );
  return result.rows[0]!.n;
}

// ---------- Reportes ----------

export interface LibraryReport {
  id: string;
  resourceId: string;
  resourceName: string;
  resourceStatus: LibraryStatus;
  reporterName: string | null;
  communityName: string | null;
  reason: string;
  status: 'abierto' | 'cerrado';
  closedAt: Date | null;
  createdAt: Date;
}

export type ReportLibraryResult = { ok: true } | { ok: false; reason: 'duplicate' | 'not_found' };

export async function reportLibraryResource(
  db: Queryable,
  input: { resourceId: string; reporterUserId: string; communityId: string; reason: string },
): Promise<ReportLibraryResult> {
  try {
    const result = await db.query(
      `INSERT INTO library_reports (resource_id, reporter_user_id, community_id, reason)
       SELECT id, $2, $3, $4 FROM library_resources WHERE id = $1`,
      [input.resourceId, input.reporterUserId, input.communityId, input.reason],
    );
    if (result.rowCount === 0) return { ok: false, reason: 'not_found' };
    return { ok: true };
  } catch (error) {
    if ((error as { code?: string }).code === UNIQUE_VIOLATION) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function listLibraryReports(db: Queryable, status: 'abierto' | 'cerrado' = 'abierto'): Promise<LibraryReport[]> {
  const result = await db.query<LibraryReport>(
    `SELECT p.id, p.resource_id AS "resourceId", r.name AS "resourceName", r.status AS "resourceStatus",
            ru.display_name AS "reporterName", c.name AS "communityName", p.reason, p.status,
            p.closed_at AS "closedAt", p.created_at AS "createdAt"
       FROM library_reports p
       JOIN library_resources r ON r.id = p.resource_id
       LEFT JOIN users ru ON ru.id = p.reporter_user_id
       LEFT JOIN communities c ON c.id = p.community_id
      WHERE p.status = $1
      ORDER BY p.created_at DESC
      LIMIT 200`,
    [status],
  );
  return result.rows;
}

export async function closeLibraryReport(db: Queryable, id: string, userId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE library_reports SET status = 'cerrado', closed_by = $2, closed_at = now() WHERE id = $1 AND status = 'abierto'`,
    [id, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

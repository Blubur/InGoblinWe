import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

// ---------- Ajustes ----------

export interface ReportReason {
  clave: string;
  etiqueta: string;
}

export interface WordFilterEntry {
  palabra: string;
  /** censurar: se sustituye por asteriscos. bloquear: no se deja publicar. */
  accion: 'censurar' | 'bloquear';
}

export interface ModerationSettings {
  reportReasons: ReportReason[];
  wordFilter: WordFilterEntry[];
}

export const DEFAULT_REPORT_REASONS: ReportReason[] = [
  { clave: 'spam', etiqueta: 'Spam o publicidad' },
  { clave: 'ofensivo', etiqueta: 'Ofensivo o acoso' },
  { clave: 'fuera_de_tema', etiqueta: 'Fuera de tema' },
  { clave: 'otro', etiqueta: 'Otro motivo' },
];

export async function getModerationSettings(db: Queryable, communityId: string): Promise<ModerationSettings> {
  const result = await db.query<ModerationSettings>(
    `SELECT report_reasons AS "reportReasons", word_filter AS "wordFilter" FROM moderation_settings WHERE community_id = $1`,
    [communityId],
  );
  const row = result.rows[0];
  return {
    reportReasons: row && row.reportReasons.length > 0 ? row.reportReasons : DEFAULT_REPORT_REASONS,
    wordFilter: row?.wordFilter ?? [],
  };
}

export async function saveModerationSettings(db: Queryable, communityId: string, settings: ModerationSettings, userId: string): Promise<ModerationSettings> {
  await db.query(
    `INSERT INTO moderation_settings (community_id, report_reasons, word_filter, updated_by) VALUES ($1, $2::jsonb, $3::jsonb, $4)
     ON CONFLICT (community_id) DO UPDATE SET report_reasons = EXCLUDED.report_reasons, word_filter = EXCLUDED.word_filter,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [communityId, JSON.stringify(settings.reportReasons), JSON.stringify(settings.wordFilter), userId],
  );
  return getModerationSettings(db, communityId);
}

// ---------- Reportes ----------

export type ReportStatus = 'abierto' | 'resuelto' | 'descartado';

export interface Report {
  id: string;
  postId: string | null;
  topicId: string | null;
  topicTitle: string | null;
  forumId: string | null;
  reportedUserId: string | null;
  reportedUserName: string | null;
  reporterId: string | null;
  reporterName: string | null;
  reason: string;
  comment: string;
  excerpt: string;
  status: ReportStatus;
  resolvedByName: string | null;
  resolutionNote: string;
  createdAt: Date;
  resolvedAt: Date | null;
}

const REPORT_COLUMNS = `r.id, r.post_id AS "postId", r.topic_id AS "topicId", t.title AS "topicTitle", r.forum_id AS "forumId",
  r.reported_user_id AS "reportedUserId", ru.display_name AS "reportedUserName", r.reporter_id AS "reporterId",
  rp.display_name AS "reporterName", r.reason, r.comment, r.excerpt, r.status, rb.display_name AS "resolvedByName",
  r.resolution_note AS "resolutionNote", r.created_at AS "createdAt", r.resolved_at AS "resolvedAt"`;

const REPORT_FROM = `reports r
  LEFT JOIN topics t ON t.community_id = r.community_id AND t.id = r.topic_id
  LEFT JOIN users ru ON ru.id = r.reported_user_id
  LEFT JOIN users rp ON rp.id = r.reporter_id
  LEFT JOIN users rb ON rb.id = r.resolved_by`;

export interface NewReport {
  postId: string;
  topicId: string;
  forumId: string;
  reportedUserId: string | null;
  reporterId: string;
  reason: string;
  comment: string;
  excerpt: string;
}

/** Crea un reporte; 'duplicate' si esa persona ya tiene uno abierto sobre ese mensaje. */
export async function createReport(db: Queryable, communityId: string, input: NewReport): Promise<{ ok: true; id: string } | { ok: false; reason: 'duplicate' }> {
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO reports (community_id, post_id, topic_id, forum_id, reported_user_id, reporter_id, reason, comment, excerpt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [communityId, input.postId, input.topicId, input.forumId, input.reportedUserId, input.reporterId, input.reason, input.comment, input.excerpt],
    );
    return { ok: true, id: result.rows[0]!.id };
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function listReports(db: Queryable, communityId: string, options: { status?: ReportStatus; limit: number; offset: number }): Promise<Report[]> {
  const result = await db.query<Report>(
    `SELECT ${REPORT_COLUMNS} FROM ${REPORT_FROM}
      WHERE r.community_id = $1 AND ($2::text IS NULL OR r.status = $2)
      ORDER BY r.created_at DESC, r.id DESC LIMIT $3 OFFSET $4`,
    [communityId, options.status ?? null, options.limit, options.offset],
  );
  return result.rows;
}

export async function findReport(db: Queryable, communityId: string, id: string): Promise<Report | null> {
  const result = await db.query<Report>(`SELECT ${REPORT_COLUMNS} FROM ${REPORT_FROM} WHERE r.community_id = $1 AND r.id = $2`, [communityId, id]);
  return result.rows[0] ?? null;
}

/** Cierra un reporte abierto (resuelto o descartado). null si no existe o ya estaba cerrado. */
export async function closeReport(
  db: Queryable,
  communityId: string,
  id: string,
  input: { status: 'resuelto' | 'descartado'; note: string; userId: string },
): Promise<Report | null> {
  const result = await db.query(
    `UPDATE reports SET status = $3, resolution_note = $4, resolved_by = $5, resolved_at = now()
      WHERE community_id = $1 AND id = $2 AND status = 'abierto'`,
    [communityId, id, input.status, input.note, input.userId],
  );
  if ((result.rowCount ?? 0) === 0) return null;
  return findReport(db, communityId, id);
}

/** Reportes abiertos por foro (para contar los que puede ver cada moderador). */
export async function countOpenReportsByForum(db: Queryable, communityId: string): Promise<Map<string | null, number>> {
  const result = await db.query<{ forumId: string | null; count: number }>(
    `SELECT forum_id AS "forumId", count(*)::int AS count FROM reports WHERE community_id = $1 AND status = 'abierto' GROUP BY forum_id`,
    [communityId],
  );
  return new Map(result.rows.map((row) => [row.forumId, row.count]));
}

// ---------- Sanciones ----------

export type SanctionKind = 'silencio' | 'expulsion';

export interface Sanction {
  id: string;
  userId: string;
  userName: string | null;
  kind: SanctionKind;
  reason: string;
  expiresAt: Date | null;
  createdByName: string | null;
  createdAt: Date;
  revokedAt: Date | null;
  revokedByName: string | null;
}

const SANCTION_COLUMNS = `s.id, s.user_id AS "userId", u.display_name AS "userName", s.kind, s.reason, s.expires_at AS "expiresAt",
  c.display_name AS "createdByName", s.created_at AS "createdAt", s.revoked_at AS "revokedAt", r.display_name AS "revokedByName"`;

const SANCTION_FROM = `member_sanctions s
  LEFT JOIN users u ON u.id = s.user_id LEFT JOIN users c ON c.id = s.created_by LEFT JOIN users r ON r.id = s.revoked_by`;

export async function createSanction(
  db: Queryable,
  communityId: string,
  input: { userId: string; kind: SanctionKind; reason: string; expiresAt: Date | null; createdBy: string },
): Promise<Sanction> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO member_sanctions (community_id, user_id, kind, reason, expires_at, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [communityId, input.userId, input.kind, input.reason, input.expiresAt, input.createdBy],
  );
  const saved = await db.query<Sanction>(`SELECT ${SANCTION_COLUMNS} FROM ${SANCTION_FROM} WHERE s.id = $1`, [result.rows[0]!.id]);
  return saved.rows[0]!;
}

/** Levanta una sanción vigente. null si no existe o ya no estaba vigente. */
export async function revokeSanction(db: Queryable, communityId: string, id: string, userId: string): Promise<Sanction | null> {
  const result = await db.query(
    `UPDATE member_sanctions SET revoked_at = now(), revoked_by = $3
      WHERE community_id = $1 AND id = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [communityId, id, userId],
  );
  if ((result.rowCount ?? 0) === 0) return null;
  const saved = await db.query<Sanction>(`SELECT ${SANCTION_COLUMNS} FROM ${SANCTION_FROM} WHERE s.id = $1`, [id]);
  return saved.rows[0] ?? null;
}

/** Sanciones (las vigentes, o todas), las más recientes primero; opcionalmente de una persona. */
export async function listSanctions(
  db: Queryable,
  communityId: string,
  options: { userId?: string; activeOnly: boolean; limit: number; offset: number },
): Promise<Sanction[]> {
  const result = await db.query<Sanction>(
    `SELECT ${SANCTION_COLUMNS} FROM ${SANCTION_FROM}
      WHERE s.community_id = $1 AND ($2::uuid IS NULL OR s.user_id = $2)
        AND (NOT $3 OR (s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now())))
      ORDER BY s.created_at DESC, s.id DESC LIMIT $4 OFFSET $5`,
    [communityId, options.userId ?? null, options.activeOnly, options.limit, options.offset],
  );
  return result.rows;
}

/**
 * La sanción vigente más fuerte de alguien en una comunidad (la expulsión antes que el silencio;
 * entre iguales, la que dura más). null si no tiene.
 */
export async function activeSanction(db: Queryable, communityId: string, userId: string): Promise<Pick<Sanction, 'kind' | 'reason' | 'expiresAt'> | null> {
  const result = await db.query<Pick<Sanction, 'kind' | 'reason' | 'expiresAt'>>(
    `SELECT kind, reason, expires_at AS "expiresAt" FROM member_sanctions
      WHERE community_id = $1 AND user_id = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
      ORDER BY (kind = 'expulsion') DESC, expires_at DESC NULLS FIRST LIMIT 1`,
    [communityId, userId],
  );
  return result.rows[0] ?? null;
}

// ---------- Historial ----------

export interface ModerationLogEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetUserId: string | null;
  targetUserName: string | null;
  topicId: string | null;
  postId: string | null;
  details: string;
  createdAt: Date;
}

export async function logModeration(
  db: Queryable,
  communityId: string,
  entry: { actorId: string; action: string; targetUserId?: string | null; topicId?: string | null; postId?: string | null; details?: string },
): Promise<void> {
  await db.query(
    `INSERT INTO moderation_log (community_id, actor_id, action, target_user_id, topic_id, post_id, details) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      communityId,
      entry.actorId,
      entry.action,
      entry.targetUserId ?? null,
      entry.topicId ?? null,
      entry.postId ?? null,
      (entry.details ?? '').slice(0, 1000),
    ],
  );
}

export async function listModerationLog(
  db: Queryable,
  communityId: string,
  options: { userId?: string; limit: number; offset: number },
): Promise<ModerationLogEntry[]> {
  const result = await db.query<ModerationLogEntry>(
    `SELECT l.id, l.actor_id AS "actorId", a.display_name AS "actorName", l.action, l.target_user_id AS "targetUserId",
            t.display_name AS "targetUserName", l.topic_id AS "topicId", l.post_id AS "postId", l.details, l.created_at AS "createdAt"
       FROM moderation_log l LEFT JOIN users a ON a.id = l.actor_id LEFT JOIN users t ON t.id = l.target_user_id
      WHERE l.community_id = $1 AND ($2::uuid IS NULL OR l.target_user_id = $2 OR l.actor_id = $2)
      ORDER BY l.created_at DESC, l.id DESC LIMIT $3 OFFSET $4`,
    [communityId, options.userId ?? null, options.limit, options.offset],
  );
  return result.rows;
}

/** Texto (HTML) de un mensaje, para el fragmento del reporte. */
export async function findPostBody(db: Queryable, communityId: string, postId: string): Promise<string | null> {
  const result = await db.query<{ body: string }>('SELECT body FROM posts WHERE community_id = $1 AND id = $2', [communityId, postId]);
  return result.rows[0]?.body ?? null;
}

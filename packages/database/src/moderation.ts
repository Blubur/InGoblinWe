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
  /** Reportes abiertos (de personas distintas) con los que un mensaje se oculta solo. null: nunca. */
  autoHideThreshold: number | null;
  /** Avisar en la campana a quien puede atender un reporte nuevo. */
  notifyModerators: boolean;
}

/** Lo que se guarda: los ajustes nuevos son opcionales (si faltan, se conservan los que había). */
export type ModerationSettingsInput = Pick<ModerationSettings, 'reportReasons' | 'wordFilter'> &
  Partial<Pick<ModerationSettings, 'autoHideThreshold' | 'notifyModerators'>>;

export const DEFAULT_REPORT_REASONS: ReportReason[] = [
  { clave: 'spam', etiqueta: 'Spam o publicidad' },
  { clave: 'ofensivo', etiqueta: 'Ofensivo o acoso' },
  { clave: 'fuera_de_tema', etiqueta: 'Fuera de tema' },
  { clave: 'otro', etiqueta: 'Otro motivo' },
];

export async function getModerationSettings(db: Queryable, communityId: string): Promise<ModerationSettings> {
  const result = await db.query<ModerationSettings>(
    `SELECT report_reasons AS "reportReasons", word_filter AS "wordFilter", auto_hide_threshold AS "autoHideThreshold",
            notify_moderators AS "notifyModerators"
       FROM moderation_settings WHERE community_id = $1`,
    [communityId],
  );
  const row = result.rows[0];
  return {
    reportReasons: row && row.reportReasons.length > 0 ? row.reportReasons : DEFAULT_REPORT_REASONS,
    wordFilter: row?.wordFilter ?? [],
    autoHideThreshold: row?.autoHideThreshold ?? null,
    notifyModerators: row?.notifyModerators ?? true,
  };
}

export async function saveModerationSettings(db: Queryable, communityId: string, settings: ModerationSettingsInput, userId: string): Promise<ModerationSettings> {
  const current = await getModerationSettings(db, communityId);
  const autoHide = settings.autoHideThreshold === undefined ? current.autoHideThreshold : settings.autoHideThreshold;
  const notify = settings.notifyModerators ?? current.notifyModerators;
  await db.query(
    `INSERT INTO moderation_settings (community_id, report_reasons, word_filter, updated_by, auto_hide_threshold, notify_moderators)
     VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6)
     ON CONFLICT (community_id) DO UPDATE SET report_reasons = EXCLUDED.report_reasons, word_filter = EXCLUDED.word_filter,
       updated_by = EXCLUDED.updated_by, auto_hide_threshold = EXCLUDED.auto_hide_threshold,
       notify_moderators = EXCLUDED.notify_moderators, updated_at = now()`,
    [communityId, JSON.stringify(settings.reportReasons), JSON.stringify(settings.wordFilter), userId, autoHide, notify],
  );
  return getModerationSettings(db, communityId);
}

// ---------- Reportes ----------

export type ReportStatus = 'abierto' | 'resuelto' | 'descartado';

/** Qué se reporta: un mensaje del foro, un perfil o un mensaje privado. */
export type ReportTargetKind = 'mensaje' | 'perfil' | 'privado';

export interface Report {
  id: string;
  targetKind: ReportTargetKind;
  /** De mensajes privados: conversación y mensaje (null si se borraron). */
  conversationId: string | null;
  messageId: string | null;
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

const REPORT_COLUMNS = `r.id, r.target_kind AS "targetKind", r.conversation_id AS "conversationId", r.message_id AS "messageId", r.post_id AS "postId", r.topic_id AS "topicId", t.title AS "topicTitle", r.forum_id AS "forumId",
  r.reported_user_id AS "reportedUserId", ru.display_name AS "reportedUserName", r.reporter_id AS "reporterId",
  rp.display_name AS "reporterName", r.reason, r.comment, r.excerpt, r.status, rb.display_name AS "resolvedByName",
  r.resolution_note AS "resolutionNote", r.created_at AS "createdAt", r.resolved_at AS "resolvedAt"`;

const REPORT_FROM = `reports r
  LEFT JOIN topics t ON t.community_id = r.community_id AND t.id = r.topic_id
  LEFT JOIN users ru ON ru.id = r.reported_user_id
  LEFT JOIN users rp ON rp.id = r.reporter_id
  LEFT JOIN users rb ON rb.id = r.resolved_by`;

export interface NewReport {
  /** Por defecto, 'mensaje' (del foro). */
  targetKind?: ReportTargetKind;
  /** Mensaje del foro (null en perfiles y privados). */
  postId: string | null;
  topicId: string | null;
  forumId: string | null;
  /** Mensaje privado (solo en 'privado'). */
  conversationId?: string | null;
  messageId?: string | null;
  reportedUserId: string | null;
  reporterId: string;
  reason: string;
  comment: string;
  excerpt: string;
}

/** Crea un reporte; 'duplicate' si esa persona ya tiene uno abierto sobre lo mismo (mensaje, perfil o privado). */
export async function createReport(db: Queryable, communityId: string, input: NewReport): Promise<{ ok: true; id: string } | { ok: false; reason: 'duplicate' }> {
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO reports (community_id, post_id, topic_id, forum_id, reported_user_id, reporter_id, reason, comment, excerpt,
                            target_kind, conversation_id, message_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        communityId,
        input.postId,
        input.topicId,
        input.forumId,
        input.reportedUserId,
        input.reporterId,
        input.reason,
        input.comment,
        input.excerpt,
        input.targetKind ?? 'mensaje',
        input.conversationId ?? null,
        input.messageId ?? null,
      ],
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

/** Reportes abiertos (de personas distintas) sobre un mensaje del foro. */
export async function countOpenReportsOnPost(db: Queryable, communityId: string, postId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(DISTINCT reporter_id)::int AS count FROM reports WHERE community_id = $1 AND post_id = $2 AND status = 'abierto'`,
    [communityId, postId],
  );
  return result.rows[0]?.count ?? 0;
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

/** advertencia: no limita nada; queda en el historial y avisa a la persona. */
export type SanctionKind = 'silencio' | 'expulsion' | 'advertencia';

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
      WHERE community_id = $1 AND id = $2 AND kind <> 'advertencia' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
    [communityId, id, userId],
  );
  if ((result.rowCount ?? 0) === 0) return null;
  const saved = await db.query<Sanction>(`SELECT ${SANCTION_COLUMNS} FROM ${SANCTION_FROM} WHERE s.id = $1`, [id]);
  return saved.rows[0] ?? null;
}

/**
 * Sanciones (las vigentes, o todas), las más recientes primero; opcionalmente de una persona.
 * Las advertencias no están nunca «vigentes» (no limitan nada): salen solo al pedir todas.
 */
export async function listSanctions(
  db: Queryable,
  communityId: string,
  options: { userId?: string; activeOnly: boolean; limit: number; offset: number },
): Promise<Sanction[]> {
  const result = await db.query<Sanction>(
    `SELECT ${SANCTION_COLUMNS} FROM ${SANCTION_FROM}
      WHERE s.community_id = $1 AND ($2::uuid IS NULL OR s.user_id = $2)
        AND (NOT $3 OR (s.kind <> 'advertencia' AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now())))
      ORDER BY s.created_at DESC, s.id DESC LIMIT $4 OFFSET $5`,
    [communityId, options.userId ?? null, options.activeOnly, options.limit, options.offset],
  );
  return result.rows;
}

/** Sanción que limita algo (las advertencias no). */
export type ActiveSanction = Pick<Sanction, 'reason' | 'expiresAt'> & { kind: Exclude<SanctionKind, 'advertencia'> };

/**
 * La sanción vigente más fuerte de alguien en una comunidad (la expulsión antes que el silencio;
 * entre iguales, la que dura más). null si no tiene.
 */
export async function activeSanction(db: Queryable, communityId: string, userId: string): Promise<ActiveSanction | null> {
  const result = await db.query<ActiveSanction>(
    `SELECT kind, reason, expires_at AS "expiresAt" FROM member_sanctions
      WHERE community_id = $1 AND user_id = $2 AND kind <> 'advertencia' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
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
  /** actorId null: lo hizo el sistema (p. ej. ocultar un mensaje al llegar a N reportes). */
  entry: { actorId: string | null; action: string; targetUserId?: string | null; topicId?: string | null; postId?: string | null; details?: string },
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

/** Autor de un mensaje privado de la comunidad y su texto, para reportarlo. null si no existe. */
export async function findPrivateMessageForReport(
  db: Queryable,
  communityId: string,
  messageId: string,
): Promise<{ conversationId: string; authorId: string | null; body: string } | null> {
  const result = await db.query<{ conversationId: string; authorId: string | null; body: string }>(
    `SELECT conversation_id AS "conversationId", author_id AS "authorId", body FROM private_messages WHERE community_id = $1 AND id = $2`,
    [communityId, messageId],
  );
  return result.rows[0] ?? null;
}

// ---------- Mensajes ocultos ----------

/**
 * Oculta o vuelve a mostrar un mensaje del foro (no borrado). Devuelve si cambió algo: false si no
 * existe, está borrado o ya estaba así.
 */
export async function setPostHidden(db: Queryable, communityId: string, postId: string, hidden: boolean): Promise<boolean> {
  const result = await db.query(
    `UPDATE posts SET hidden_at = CASE WHEN $3 THEN now() ELSE NULL END
      WHERE community_id = $1 AND id = $2 AND deleted_at IS NULL AND (hidden_at IS NULL) = $3`,
    [communityId, postId, hidden],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Cuándo se ocultó un mensaje (null si está visible o no existe). */
export async function findPostHiddenAt(db: Queryable, communityId: string, postId: string): Promise<Date | null> {
  const result = await db.query<{ hiddenAt: Date | null }>(`SELECT hidden_at AS "hiddenAt" FROM posts WHERE community_id = $1 AND id = $2`, [
    communityId,
    postId,
  ]);
  return result.rows[0]?.hiddenAt ?? null;
}

// ---------- Moderadores ----------

/**
 * Personas que podrían moderar algo: administradores y quien tiene una regla que permite
 * moderation.manage o forum.delete (directa o por un grupo al que pertenece). Es una criba: luego
 * hay que comprobar con su resolutor si pueden atender un reporte concreto. Como mucho 200.
 */
export async function listModeratorCandidateIds(db: Queryable, communityId: string): Promise<string[]> {
  const result = await db.query<{ userId: string }>(
    `SELECT m.user_id AS "userId" FROM memberships m WHERE m.community_id = $1 AND m.role = 'admin'
     UNION
     SELECT r.user_id FROM permission_rules r
      JOIN memberships m ON m.community_id = r.community_id AND m.user_id = r.user_id
      WHERE r.community_id = $1 AND r.allowed AND r.permission IN ('moderation.manage', 'forum.delete') AND r.user_id IS NOT NULL
     UNION
     SELECT m.user_id FROM permission_rules r
      JOIN memberships m ON m.community_id = r.community_id
      WHERE r.community_id = $1 AND r.allowed AND r.permission IN ('moderation.manage', 'forum.delete') AND r.group_id IS NOT NULL
        AND goblins_in_group($1, r.group_id, m.user_id)
     LIMIT 200`,
    [communityId],
  );
  return result.rows.map((row) => row.userId);
}

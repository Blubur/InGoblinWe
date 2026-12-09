import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/** Números para el escritorio del panel central. */
export interface PlatformStats {
  communitiesTotal: number;
  communitiesActive: number;
  communitiesSuspended: number;
  accountsTotal: number;
  accountsDisabled: number;
  membershipsTotal: number;
  topicsTotal: number;
  postsTotal: number;
}

interface StatsRow {
  communities_total: string;
  communities_active: string;
  communities_suspended: string;
  accounts_total: string;
  accounts_disabled: string;
  memberships_total: string;
  topics_total: string;
  posts_total: string;
}

/** Una consulta por tabla: son recuentos simples y esto se visita poco (solo el panel central). */
export async function platformStats(db: Queryable): Promise<PlatformStats> {
  const result = await db.query<StatsRow>(
    `SELECT
       (SELECT count(*) FROM communities) AS communities_total,
       (SELECT count(*) FROM communities WHERE status = 'active') AS communities_active,
       (SELECT count(*) FROM communities WHERE status = 'suspended') AS communities_suspended,
       (SELECT count(*) FROM users) AS accounts_total,
       (SELECT count(*) FROM users WHERE status = 'disabled') AS accounts_disabled,
       (SELECT count(*) FROM memberships) AS memberships_total,
       (SELECT count(*) FROM topics) AS topics_total,
       (SELECT count(*) FROM posts) AS posts_total`,
  );
  const row = result.rows[0]!;
  return {
    communitiesTotal: Number(row.communities_total),
    communitiesActive: Number(row.communities_active),
    communitiesSuspended: Number(row.communities_suspended),
    accountsTotal: Number(row.accounts_total),
    accountsDisabled: Number(row.accounts_disabled),
    membershipsTotal: Number(row.memberships_total),
    topicsTotal: Number(row.topics_total),
    postsTotal: Number(row.posts_total),
  };
}

export type PlatformAuditAction =
  | 'community.create'
  | 'community.status'
  | 'community.delete'
  | 'community.transfer'
  | 'account.can_create_communities'
  | 'account.status'
  | 'account.promote_owner'
  | 'account.password_reset'
  | 'account.two_factor_reset'
  | 'account.email'
  | 'platform.block_add'
  | 'platform.block_remove'
  | 'platform.banner'
  | 'platform.maintenance'
  | 'platform.backup'
  | 'library.review'
  | 'library.status'
  | 'library.featured'
  | 'library.report_close';

/** Una línea del registro del panel central. */
export interface PlatformAuditEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: PlatformAuditAction;
  targetType: string;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

interface AuditRow {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: PlatformAuditAction;
  target_type: string;
  target_id: string | null;
  detail: Record<string, unknown>;
  created_at: Date;
}

/** Deja constancia de una acción del propietario en el panel central. */
export async function logPlatformAction(
  db: Queryable,
  entry: { actorUserId: string; action: PlatformAuditAction; targetType: string; targetId?: string; detail?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    `INSERT INTO platform_audit_log (actor_user_id, action, target_type, target_id, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [entry.actorUserId, entry.action, entry.targetType, entry.targetId ?? null, JSON.stringify(entry.detail ?? {})],
  );
}

/** Las últimas entradas del registro, las más recientes primero (como mucho 50 por página). */
export async function listPlatformAuditLog(db: Queryable, options: { before?: string; limit?: number } = {}): Promise<PlatformAuditEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 50);
  const result = await db.query<AuditRow>(
    `SELECT l.id, l.actor_user_id, u.email AS actor_email, l.action, l.target_type, l.target_id, l.detail, l.created_at
       FROM platform_audit_log l
       LEFT JOIN users u ON u.id = l.actor_user_id
      WHERE $1::timestamptz IS NULL OR l.created_at < $1::timestamptz
      ORDER BY l.created_at DESC
      LIMIT $2`,
    [options.before ?? null, limit],
  );
  return result.rows.map((row) => ({
    id: row.id,
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    detail: row.detail,
    createdAt: row.created_at.toISOString(),
  }));
}

/** Una semana del gráfico de altas: cuántas cuentas y comunidades nuevas empezaron esa semana. */
export interface GrowthWeek {
  weekStart: string;
  accounts: number;
  communities: number;
}

interface GrowthRow {
  week_start: Date;
  accounts: string;
  communities: string;
}

/**
 * Altas por semana, de las últimas `weeks` semanas hacia atrás (la semana actual incluida,
 * aunque esté a medias). Cuenta por `created_at`, así que no hace falta guardar nada aparte.
 */
export async function platformGrowth(db: Queryable, weeks = 12): Promise<GrowthWeek[]> {
  const result = await db.query<GrowthRow>(
    `WITH weeks AS (
       SELECT date_trunc('week', now()) - (n || ' weeks')::interval AS week_start
         FROM generate_series(0, $1 - 1) AS n
     )
     SELECT w.week_start,
            (SELECT count(*) FROM users u WHERE date_trunc('week', u.created_at) = w.week_start) AS accounts,
            (SELECT count(*) FROM communities c WHERE date_trunc('week', c.created_at) = w.week_start) AS communities
       FROM weeks w
      ORDER BY w.week_start`,
    [weeks],
  );
  return result.rows.map((row) => ({
    weekStart: row.week_start.toISOString(),
    accounts: Number(row.accounts),
    communities: Number(row.communities),
  }));
}

/** Una comunidad en el ranking de actividad reciente. */
export interface ActiveCommunity {
  id: string;
  slug: string;
  name: string;
  recentTopics: number;
  recentPosts: number;
  lastActivityAt: string | null;
}

interface ActiveCommunityRow {
  id: string;
  slug: string;
  name: string;
  recent_topics: string;
  recent_posts: string;
  last_activity_at: Date | null;
}

/** Las comunidades activas con más mensajes en los últimos `days` días, la más activa primero. */
export async function mostActiveCommunities(db: Queryable, options: { days?: number; limit?: number } = {}): Promise<ActiveCommunity[]> {
  const days = options.days ?? 7;
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 50);
  const result = await db.query<ActiveCommunityRow>(
    `SELECT c.id, c.slug, c.name,
            (SELECT count(*) FROM topics t WHERE t.community_id = c.id AND t.created_at >= now() - ($1 || ' days')::interval) AS recent_topics,
            (SELECT count(*) FROM posts p WHERE p.community_id = c.id AND p.created_at >= now() - ($1 || ' days')::interval) AS recent_posts,
            (SELECT max(t.last_post_at) FROM topics t WHERE t.community_id = c.id) AS last_activity_at
       FROM communities c
      WHERE c.status = 'active'
      ORDER BY recent_posts DESC, recent_topics DESC, last_activity_at DESC NULLS LAST
      LIMIT $2`,
    [days, limit],
  );
  return result.rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    recentTopics: Number(row.recent_topics),
    recentPosts: Number(row.recent_posts),
    lastActivityAt: row.last_activity_at?.toISOString() ?? null,
  }));
}

/** El aviso global de la plataforma (una fila única). */
export interface PlatformBanner {
  message: string;
  enabled: boolean;
}

/** Lo que ve cualquier comunidad: null si está apagado, para no tener que comprobar `enabled` fuera. */
export async function getActivePlatformBanner(db: Queryable): Promise<string | null> {
  const result = await db.query<{ banner_message: string; banner_enabled: boolean }>(
    `SELECT banner_message, banner_enabled FROM platform_settings WHERE id = true`,
  );
  const row = result.rows[0];
  return row?.banner_enabled && row.banner_message.trim() ? row.banner_message : null;
}

/** Lo que ve el propietario en el panel: el mensaje tal cual y si está encendido, aunque esté vacío. */
export async function getPlatformBanner(db: Queryable): Promise<PlatformBanner> {
  const result = await db.query<{ banner_message: string; banner_enabled: boolean }>(
    `SELECT banner_message, banner_enabled FROM platform_settings WHERE id = true`,
  );
  const row = result.rows[0];
  return { message: row?.banner_message ?? '', enabled: row?.banner_enabled ?? false };
}

export async function setPlatformBanner(db: Queryable, banner: PlatformBanner): Promise<void> {
  await db.query(
    `UPDATE platform_settings SET banner_message = $1, banner_enabled = $2, updated_at = now() WHERE id = true`,
    [banner.message, banner.enabled],
  );
}

/** Modo mantenimiento: con enabled, las comunidades solo se abren para las cuentas propietarias. */
export interface PlatformMaintenance {
  message: string;
  enabled: boolean;
}

export async function getPlatformMaintenance(db: Queryable): Promise<PlatformMaintenance> {
  const result = await db.query<{ maintenance_message: string; maintenance_enabled: boolean }>(
    `SELECT maintenance_message, maintenance_enabled FROM platform_settings WHERE id = true`,
  );
  const row = result.rows[0];
  return { message: row?.maintenance_message ?? '', enabled: row?.maintenance_enabled ?? false };
}

export async function setPlatformMaintenance(db: Queryable, maintenance: PlatformMaintenance): Promise<void> {
  await db.query(
    `UPDATE platform_settings SET maintenance_message = $1, maintenance_enabled = $2, updated_at = now() WHERE id = true`,
    [maintenance.message, maintenance.enabled],
  );
}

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
  | 'account.can_create_communities'
  | 'account.status';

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

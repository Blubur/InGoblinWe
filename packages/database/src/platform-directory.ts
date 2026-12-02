import type { Pool } from 'pg';
import type { CommunityStatus } from './communities';
import type { MembershipRole } from './memberships';

type Queryable = Pick<Pool, 'query'>;

/** Una comunidad a la que pertenece una cuenta, vista desde la ficha de la cuenta en el panel. */
export interface AccountMembership {
  communityId: string;
  slug: string;
  name: string;
  status: CommunityStatus;
  role: MembershipRole;
}

interface AccountMembershipRow {
  community_id: string;
  slug: string;
  name: string;
  status: CommunityStatus;
  role: MembershipRole;
}

/** Todas las comunidades de las que es miembro una cuenta (con su rol en cada una), las más recientes primero. */
export async function listAccountMemberships(db: Queryable, userId: string): Promise<AccountMembership[]> {
  const result = await db.query<AccountMembershipRow>(
    `SELECT c.id AS community_id, c.slug, c.name, c.status, m.role
       FROM memberships m
       JOIN communities c ON c.id = m.community_id
      WHERE m.user_id = $1
      ORDER BY m.created_at DESC`,
    [userId],
  );
  return result.rows.map((row) => ({
    communityId: row.community_id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    role: row.role,
  }));
}

/** Un miembro reciente de una comunidad, para su ficha en el panel central. */
export interface RecentMember {
  userId: string;
  displayName: string;
  role: MembershipRole;
  joinedAt: string;
}

interface RecentMemberRow {
  user_id: string;
  display_name: string;
  role: MembershipRole;
  created_at: Date;
}

/** Vista rápida de una comunidad sin entrar en ella: sus últimos miembros y cuándo hubo actividad. */
export interface CommunityOverview {
  recentMembers: RecentMember[];
  lastActivityAt: string | null;
  topicsTotal: number;
  postsTotal: number;
}

/** Devuelve null si la comunidad no existe. */
export async function communityOverview(db: Queryable, communityId: string): Promise<CommunityOverview | null> {
  const exists = await db.query('SELECT 1 FROM communities WHERE id = $1', [communityId]);
  if (exists.rowCount === 0) return null;

  const [members, counts] = await Promise.all([
    db.query<RecentMemberRow>(
      `SELECT m.user_id, u.display_name, m.role, m.created_at
         FROM memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.community_id = $1
        ORDER BY m.created_at DESC
        LIMIT 10`,
      [communityId],
    ),
    db.query<{ topics_total: string; posts_total: string; last_activity_at: Date | null }>(
      `SELECT (SELECT count(*) FROM topics WHERE community_id = $1) AS topics_total,
              (SELECT count(*) FROM posts WHERE community_id = $1) AS posts_total,
              (SELECT max(last_post_at) FROM topics WHERE community_id = $1) AS last_activity_at`,
      [communityId],
    ),
  ]);
  const row = counts.rows[0]!;
  return {
    recentMembers: members.rows.map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      role: m.role,
      joinedAt: m.created_at.toISOString(),
    })),
    lastActivityAt: row.last_activity_at?.toISOString() ?? null,
    topicsTotal: Number(row.topics_total),
    postsTotal: Number(row.posts_total),
  };
}

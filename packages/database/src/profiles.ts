import type { Pool } from 'pg';
import type { MembershipRole } from './memberships';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

/** Perfil global de una cuenta: el mismo en todas las comunidades. */
export interface Profile {
  id: string;
  displayName: string;
  /** Enlace https a una imagen alojada fuera, o '' si no tiene. */
  avatarUrl: string;
  bio: string;
  signature: string;
  createdAt: Date;
}

/** Datos de la cuenta que solo ve su dueño. */
export interface Account extends Profile {
  email: string;
}

const PROFILE_COLUMNS = `u.id, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.bio, u.signature, u.created_at AS "createdAt"`;

/** Solo cuentas activas: una cuenta desactivada deja de tener perfil. */
export async function findAccount(db: Queryable, userId: string): Promise<Account | null> {
  const result = await db.query<Account>(
    `SELECT ${PROFILE_COLUMNS}, u.email FROM users u WHERE u.id = $1 AND u.status = 'active'`,
    [userId],
  );
  return result.rows[0] ?? null;
}

export interface MemberProfile extends Profile {
  role: MembershipRole;
  joinedAt: Date;
  /** Número de miembro en esta comunidad (1, 2, 3…): la dirección corta del perfil es /u<número>. */
  memberNumber: number;
}

/** Perfil de una cuenta como miembro de una comunidad. null si no es miembro o no está activa. */
export async function findMemberProfile(
  db: Queryable,
  communityId: string,
  userId: string,
): Promise<MemberProfile | null> {
  const result = await db.query<MemberProfile>(
    `SELECT ${PROFILE_COLUMNS}, m.role, m.created_at AS "joinedAt", m.member_number AS "memberNumber"
       FROM memberships m
       JOIN users u ON u.id = m.user_id
      WHERE m.community_id = $1 AND m.user_id = $2 AND u.status = 'active'`,
    [communityId, userId],
  );
  return result.rows[0] ?? null;
}

/** La cuenta de un número de miembro de la comunidad (solo cuentas activas). null si no existe. */
export async function findUserIdByMemberNumber(db: Queryable, communityId: string, memberNumber: number): Promise<string | null> {
  const result = await db.query<{ userId: string }>(
    `SELECT m.user_id AS "userId" FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.community_id = $1 AND m.member_number = $2 AND u.status = 'active'`,
    [communityId, memberNumber],
  );
  return result.rows[0]?.userId ?? null;
}

/** Cambia nombre público, biografía, firma y/o avatar. null si la cuenta no existe o no está activa. */
export async function updateProfile(
  db: Queryable,
  userId: string,
  changes: { displayName?: string; bio?: string; signature?: string; avatarUrl?: string },
): Promise<Account | null> {
  const result = await db.query<{ id: string }>(
    `UPDATE users
        SET display_name = COALESCE($2, display_name),
            bio = COALESCE($3, bio),
            signature = COALESCE($4, signature),
            avatar_url = COALESCE($5, avatar_url),
            updated_at = now()
      WHERE id = $1 AND status = 'active'
      RETURNING id`,
    [userId, changes.displayName ?? null, changes.bio ?? null, changes.signature ?? null, changes.avatarUrl ?? null],
  );
  if (!result.rows[0]) return null;
  return findAccount(db, userId);
}

/**
 * Cambia el email (ya en minúsculas). Devuelve false si otra cuenta ya lo usa. Si cambia de verdad,
 * el nuevo queda sin verificar.
 */
export async function changeEmail(db: Queryable, userId: string, email: string): Promise<boolean> {
  try {
    await db.query(
      `UPDATE users SET email = $2, updated_at = now(),
              email_verified_at = CASE WHEN email = $2 THEN email_verified_at ELSE NULL END
        WHERE id = $1`,
      [userId, email],
    );
    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION) {
      return false;
    }
    throw error;
  }
}

export async function changePasswordHash(db: Queryable, userId: string, passwordHash: string): Promise<void> {
  await db.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [userId, passwordHash]);
}

/** Comunidad tal como aparece en el perfil de alguien. */
export interface ProfileCommunity {
  id: string;
  slug: string;
  name: string;
  host: string | null;
}

export interface ProfileCommunities {
  /** Las que ha creado. */
  created: ProfileCommunity[];
  /** Aquellas de las que es miembro (incluye las que administra o ha creado). */
  memberOf: ProfileCommunity[];
}

const COMMUNITY_COLUMNS = `c.id, c.slug, c.name,
  (SELECT d.host FROM community_domains d WHERE d.community_id = c.id AND d.is_primary) AS host`;

/**
 * Comunidades de una cuenta para mostrar en su perfil. Nunca incluye las suspendidas: no se
 * revela que existen. (Las comunidades no tienen visibilidad propia; el acceso fino vive
 * dentro de cada una, en foros y temas.)
 */
export async function listProfileCommunities(db: Queryable, userId: string): Promise<ProfileCommunities> {
  const [created, memberOf] = await Promise.all([
    db.query<ProfileCommunity>(
      `SELECT ${COMMUNITY_COLUMNS} FROM communities c
        WHERE c.created_by = $1 AND c.status = 'active'
        ORDER BY lower(c.name), c.id`,
      [userId],
    ),
    db.query<ProfileCommunity>(
      `SELECT ${COMMUNITY_COLUMNS} FROM communities c
         JOIN memberships m ON m.community_id = c.id
        WHERE m.user_id = $1 AND c.status = 'active'
        ORDER BY lower(c.name), c.id`,
      [userId],
    ),
  ]);
  return { created: created.rows, memberOf: memberOf.rows };
}

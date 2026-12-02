import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

export type UserStatus = 'active' | 'disabled';

export interface User {
  id: string;
  email: string;
  displayName: string;
  /** Enlace https a la imagen del avatar, o '' si no tiene. */
  avatarUrl: string;
  passwordHash: string;
  isPlatformOwner: boolean;
  canCreateCommunities: boolean;
  status: UserStatus;
  /** Cuándo confirmó su correo (null: sin confirmar). */
  emailVerifiedAt: Date | null;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string;
  password_hash: string;
  is_platform_owner: boolean;
  can_create_communities: boolean;
  status: UserStatus;
  email_verified_at: Date | null;
}

const COLUMNS = 'id, email, display_name, avatar_url, password_hash, is_platform_owner, can_create_communities, status, email_verified_at';

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    passwordHash: row.password_hash,
    isPlatformOwner: row.is_platform_owner,
    canCreateCommunities: row.can_create_communities,
    status: row.status,
    emailVerifiedAt: row.email_verified_at,
  };
}

export interface NewUser {
  email: string;
  displayName: string;
  passwordHash: string;
  isPlatformOwner?: boolean;
}

/** Crea el usuario. Devuelve null si el email ya existe (sin lanzar error). */
export async function createUser(db: Queryable, input: NewUser): Promise<User | null> {
  const result = await db.query<UserRow>(
    `INSERT INTO users (email, display_name, password_hash, is_platform_owner)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING
     RETURNING ${COLUMNS}`,
    [input.email, input.displayName, input.passwordHash, input.isPlatformOwner ?? false],
  );
  return result.rows[0] ? toUser(result.rows[0]) : null;
}

export async function findUserByEmail(db: Queryable, email: string): Promise<User | null> {
  const result = await db.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE email = $1`, [email]);
  return result.rows[0] ? toUser(result.rows[0]) : null;
}

/** Solo devuelve usuarios activos: una cuenta desactivada deja de existir a efectos de sesión. */
export async function findActiveUserById(db: Queryable, id: string): Promise<User | null> {
  const result = await db.query<UserRow>(
    `SELECT ${COLUMNS} FROM users WHERE id = $1 AND status = 'active'`,
    [id],
  );
  return result.rows[0] ? toUser(result.rows[0]) : null;
}

/** Cuenta tal como la ve el propietario en su panel: sin el hash de la contraseña. */
export interface UserSummary {
  id: string;
  email: string;
  displayName: string;
  isPlatformOwner: boolean;
  canCreateCommunities: boolean;
  status: UserStatus;
  createdAt: string;
  /** Comunidades que administra. */
  adminOf: number;
}

interface UserSummaryRow {
  id: string;
  email: string;
  display_name: string;
  is_platform_owner: boolean;
  can_create_communities: boolean;
  status: UserStatus;
  created_at: Date;
  admin_of: number;
}

/** Todas las cuentas, las más recientes primero. */
export async function listUsers(db: Queryable): Promise<UserSummary[]> {
  const result = await db.query<UserSummaryRow>(
    `SELECT u.id, u.email, u.display_name, u.is_platform_owner, u.can_create_communities,
            u.status, u.created_at,
            (SELECT count(*)::int FROM memberships m
              WHERE m.user_id = u.id AND m.role = 'admin') AS admin_of
       FROM users u
      ORDER BY u.created_at DESC, u.email`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    isPlatformOwner: row.is_platform_owner,
    canCreateCommunities: row.can_create_communities,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    adminOf: row.admin_of,
  }));
}

/** Activa o desactiva el permiso de crear comunidades. Devuelve false si la cuenta no existe. */
export async function setCanCreateCommunities(db: Queryable, id: string, enabled: boolean): Promise<boolean> {
  const result = await db.query(
    `UPDATE users SET can_create_communities = $2, updated_at = now() WHERE id = $1`,
    [id, enabled],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Suspende o reactiva una cuenta global desde el panel central. Nunca toca una cuenta
 * propietaria (eso no es cosa de este interruptor); el llamador comprueba eso antes.
 * Devuelve false si la cuenta no existe o es propietaria.
 */
/**
 * Nombra propietaria de la plataforma a una cuenta existente. Solo añade el permiso: no hay
 * forma de quitárselo a nadie desde aquí (eso es a propósito; se evita dejar la plataforma sin
 * nadie que pueda recuperarla). Devuelve false si la cuenta no existe.
 */
export async function promoteToPlatformOwner(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(`UPDATE users SET is_platform_owner = true, updated_at = now() WHERE id = $1`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function setUserStatus(db: Queryable, id: string, status: UserStatus): Promise<boolean> {
  const result = await db.query(
    `UPDATE users SET status = $2, updated_at = now() WHERE id = $1 AND is_platform_owner = false`,
    [id, status],
  );
  return (result.rowCount ?? 0) > 0;
}

// ---------- Verificación del correo ----------

/** Guarda un enlace de verificación (solo su hash) para el correo actual de la cuenta. */
export async function createEmailVerification(
  db: Queryable,
  input: { userId: string; email: string; tokenHash: string; ttlSeconds: number },
): Promise<void> {
  await db.query(
    `INSERT INTO email_verifications (token_hash, user_id, email, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
    [input.tokenHash, input.userId, input.email, input.ttlSeconds],
  );
}

export type VerifyEmailResult = { ok: true; userId: string; email: string } | { ok: false; reason: 'invalid' | 'expired' | 'changed' };

/**
 * Usa un enlace de verificación: si vale (no usado, no caducado y para el correo que la cuenta
 * tiene ahora), marca el correo como verificado. Todo en una sentencia: dos clics no cuentan doble.
 */
export async function consumeEmailVerification(db: Queryable, tokenHash: string): Promise<VerifyEmailResult> {
  const found = await db.query<{ userId: string; email: string; expired: boolean; used: boolean; current: string }>(
    `SELECT v.user_id AS "userId", v.email, v.expires_at < now() AS expired, v.used_at IS NOT NULL AS used, u.email AS current
       FROM email_verifications v JOIN users u ON u.id = v.user_id WHERE v.token_hash = $1`,
    [tokenHash],
  );
  const row = found.rows[0];
  if (!row || row.used) return { ok: false, reason: 'invalid' };
  if (row.expired) return { ok: false, reason: 'expired' };
  if (row.current !== row.email) return { ok: false, reason: 'changed' };
  const used = await db.query(
    `WITH used AS (
       UPDATE email_verifications SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL RETURNING user_id, email
     )
     UPDATE users u SET email_verified_at = COALESCE(u.email_verified_at, now())
       FROM used WHERE u.id = used.user_id AND u.email = used.email`,
    [tokenHash],
  );
  if ((used.rowCount ?? 0) === 0) return { ok: false, reason: 'invalid' };
  return { ok: true, userId: row.userId, email: row.email };
}

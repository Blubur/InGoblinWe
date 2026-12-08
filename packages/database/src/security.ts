import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

// ---------- Lista negra ----------

export type BlockKind = 'ip' | 'email';

export interface BlockEntry {
  id: string;
  kind: BlockKind;
  /** IP o CIDR; correo completo o «@dominio». */
  value: string;
  reason: string;
  createdByEmail: string | null;
  createdAt: string;
  expiresAt: string | null;
}

interface BlockRow {
  id: string;
  kind: BlockKind;
  value: string;
  reason: string;
  created_by_email: string | null;
  created_at: Date;
  expires_at: Date | null;
}

function toBlock(row: BlockRow): BlockEntry {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    reason: row.reason,
    createdByEmail: row.created_by_email,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
  };
}

const BLOCK_SELECT = `SELECT b.id, b.kind, b.value, b.reason, u.email AS created_by_email, b.created_at, b.expires_at
                        FROM platform_blocklist b LEFT JOIN users u ON u.id = b.created_by`;

/** Entradas de la lista negra; con `activeOnly`, sin las caducadas. Las más recientes primero. */
export async function listBlocks(db: Queryable, options: { activeOnly?: boolean } = {}): Promise<BlockEntry[]> {
  const result = await db.query<BlockRow>(
    `${BLOCK_SELECT}
      WHERE NOT $1::boolean OR b.expires_at IS NULL OR b.expires_at > now()
      ORDER BY b.created_at DESC`,
    [options.activeOnly ?? false],
  );
  return result.rows.map(toBlock);
}

/**
 * Añade una entrada (el valor llega ya normalizado). Si ya existía la misma, la renueva con el
 * motivo y la caducidad nuevos en vez de fallar.
 */
export async function addBlock(
  db: Queryable,
  input: { kind: BlockKind; value: string; reason: string; createdBy: string; expiresInDays: number | null },
): Promise<BlockEntry> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO platform_blocklist (kind, value, reason, created_by, expires_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(days => $5::int) END)
     ON CONFLICT (kind, value) DO UPDATE
       SET reason = EXCLUDED.reason, created_by = EXCLUDED.created_by, created_at = now(), expires_at = EXCLUDED.expires_at
     RETURNING id`,
    [input.kind, input.value, input.reason, input.createdBy, input.expiresInDays],
  );
  const found = await db.query<BlockRow>(`${BLOCK_SELECT} WHERE b.id = $1`, [result.rows[0]!.id]);
  return toBlock(found.rows[0]!);
}

/** Quita una entrada. Devuelve la que había (o null si no existía). */
export async function removeBlock(db: Queryable, id: string): Promise<{ kind: BlockKind; value: string } | null> {
  const result = await db.query<{ kind: BlockKind; value: string }>(
    `DELETE FROM platform_blocklist WHERE id = $1 RETURNING kind, value`,
    [id],
  );
  return result.rows[0] ?? null;
}

// ---------- Inicios de sesión fallidos ----------

export type LoginFailureReason = 'password' | 'unknown' | 'two_factor' | 'disabled' | 'blocked';

/** Cuántos días se guardan los intentos fallidos. */
export const LOGIN_FAILURE_RETENTION_DAYS = 30;

/** Apunta un intento fallido. */
export async function recordLoginFailure(
  db: Queryable,
  input: { userId: string | null; email: string; ip: string; communityId: string | null; reason: LoginFailureReason },
): Promise<void> {
  await db.query(
    `INSERT INTO login_failures (user_id, email, ip, community_id, reason) VALUES ($1, $2, $3, $4, $5)`,
    [input.userId, input.email.slice(0, 254), input.ip.slice(0, 64), input.communityId, input.reason],
  );
}

/** Borra los intentos más antiguos que el plazo de conservación. */
export async function pruneLoginFailures(db: Queryable, days = LOGIN_FAILURE_RETENTION_DAYS): Promise<number> {
  const result = await db.query(`DELETE FROM login_failures WHERE created_at < now() - make_interval(days => $1)`, [days]);
  return result.rowCount ?? 0;
}

/** Intentos fallidos contra una cuenta (contraseña o código incorrectos) en los últimos minutos. */
export async function countRecentAccountFailures(db: Queryable, userId: string, minutes: number): Promise<number> {
  const result = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM login_failures
      WHERE user_id = $1 AND reason IN ('password', 'two_factor') AND created_at > now() - make_interval(mins => $2)`,
    [userId, minutes],
  );
  return result.rows[0]?.n ?? 0;
}

/**
 * Reserva el envío de un aviso de intentos fallidos a la cuenta: true si hacía más de `hours` horas
 * del último (o nunca se envió) y lo marca ahora. En una sola sentencia, para que dos intentos a la
 * vez no manden dos correos.
 */
export async function claimLoginAlert(db: Queryable, userId: string, hours: number): Promise<boolean> {
  const result = await db.query(
    `UPDATE users SET login_alert_sent_at = now()
      WHERE id = $1 AND status = 'active'
        AND (login_alert_sent_at IS NULL OR login_alert_sent_at < now() - make_interval(hours => $2))`,
    [userId, hours],
  );
  return (result.rowCount ?? 0) > 0;
}

export interface LoginFailureByIp {
  ip: string;
  attempts: number;
  /** Correos distintos que se probaron desde esa IP. */
  emails: number;
  lastAt: string;
}

export interface LoginFailureByEmail {
  email: string;
  userId: string | null;
  attempts: number;
  /** IPs distintas desde las que se probó. */
  ips: number;
  lastAt: string;
}

export interface LoginFailureEntry {
  id: string;
  email: string;
  ip: string;
  reason: LoginFailureReason;
  /** Comunidad donde fue (null: panel central). */
  communitySlug: string | null;
  createdAt: string;
}

export interface LoginFailureSummary {
  hours: number;
  total: number;
  byIp: LoginFailureByIp[];
  byEmail: LoginFailureByEmail[];
  recent: LoginFailureEntry[];
}

/** Resumen para el panel central: los que más fallan por IP y por correo, y los últimos intentos. */
export async function loginFailureSummary(db: Queryable, hours: number, limit = 20): Promise<LoginFailureSummary> {
  const total = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM login_failures WHERE created_at > now() - make_interval(hours => $1)`,
    [hours],
  );
  const byIp = await db.query<{ ip: string; attempts: number; emails: number; last_at: Date }>(
    `SELECT ip, count(*)::int AS attempts, count(DISTINCT email)::int AS emails, max(created_at) AS last_at
       FROM login_failures WHERE created_at > now() - make_interval(hours => $1)
      GROUP BY ip ORDER BY attempts DESC, last_at DESC LIMIT $2`,
    [hours, limit],
  );
  const byEmail = await db.query<{ email: string; user_id: string | null; attempts: number; ips: number; last_at: Date }>(
    `SELECT email, (array_agg(user_id) FILTER (WHERE user_id IS NOT NULL))[1] AS user_id,
            count(*)::int AS attempts, count(DISTINCT ip)::int AS ips, max(created_at) AS last_at
       FROM login_failures WHERE created_at > now() - make_interval(hours => $1)
      GROUP BY email ORDER BY attempts DESC, last_at DESC LIMIT $2`,
    [hours, limit],
  );
  const recent = await db.query<{ id: string; email: string; ip: string; reason: LoginFailureReason; slug: string | null; created_at: Date }>(
    `SELECT f.id::text AS id, f.email, f.ip, f.reason, c.slug, f.created_at
       FROM login_failures f LEFT JOIN communities c ON c.id = f.community_id
      WHERE f.created_at > now() - make_interval(hours => $1)
      ORDER BY f.created_at DESC, f.id DESC LIMIT 50`,
    [hours],
  );
  return {
    hours,
    total: total.rows[0]?.n ?? 0,
    byIp: byIp.rows.map((row) => ({ ip: row.ip, attempts: row.attempts, emails: row.emails, lastAt: row.last_at.toISOString() })),
    byEmail: byEmail.rows.map((row) => ({
      email: row.email,
      userId: row.user_id,
      attempts: row.attempts,
      ips: row.ips,
      lastAt: row.last_at.toISOString(),
    })),
    recent: recent.rows.map((row) => ({
      id: row.id,
      email: row.email,
      ip: row.ip,
      reason: row.reason,
      communitySlug: row.slug,
      createdAt: row.created_at.toISOString(),
    })),
  };
}

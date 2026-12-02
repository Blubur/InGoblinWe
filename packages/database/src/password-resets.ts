import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

/** Guarda un enlace para restablecer la contraseña (solo su hash). */
export async function createPasswordReset(
  db: Queryable,
  input: { userId: string; email: string; tokenHash: string; ttlSeconds: number; requestedBy?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO password_resets (token_hash, user_id, email, requested_by, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
    [input.tokenHash, input.userId, input.email, input.requestedBy ?? null, input.ttlSeconds],
  );
}

export type PasswordResetResult =
  | { ok: true; userId: string; email: string; sessionsClosed: number }
  | { ok: false; reason: 'invalid' | 'expired' | 'changed' };

/**
 * Usa un enlace para restablecer la contraseña. Si vale (no usado, no caducado, para el correo que
 * la cuenta tiene ahora y con la cuenta activa), en una sola transacción:
 * - pone la contraseña nueva;
 * - da el correo por confirmado (abrir el enlace demuestra que es suyo);
 * - anula este enlace y cualquier otro pendiente de la cuenta;
 * - cierra todas sus sesiones (quien tuviera la contraseña vieja se queda fuera).
 * La fila se bloquea, así que dos envíos a la vez del mismo enlace no cuentan doble.
 */
export async function consumePasswordReset(pool: Pool, tokenHash: string, passwordHash: string): Promise<PasswordResetResult> {
  return withTransaction(pool, async (client) => {
    const found = await client.query<{ userId: string; email: string; expired: boolean; used: boolean; current: string; active: boolean }>(
      `SELECT r.user_id AS "userId", r.email, r.expires_at < now() AS expired, r.used_at IS NOT NULL AS used,
              u.email AS current, u.status = 'active' AS active
         FROM password_resets r JOIN users u ON u.id = r.user_id
        WHERE r.token_hash = $1
          FOR UPDATE OF r`,
      [tokenHash],
    );
    const row = found.rows[0];
    if (!row || row.used || !row.active) return { ok: false, reason: 'invalid' } as const;
    if (row.expired) return { ok: false, reason: 'expired' } as const;
    if (row.current !== row.email) return { ok: false, reason: 'changed' } as const;

    await client.query(
      `UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`,
      [row.userId, passwordHash],
    );
    await client.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [row.userId]);
    const sessions = await client.query(`DELETE FROM sessions WHERE user_id = $1`, [row.userId]);
    return { ok: true, userId: row.userId, email: row.email, sessionsClosed: sessions.rowCount ?? 0 } as const;
  });
}

/** Cierra todas las sesiones de una cuenta (por ejemplo, al forzar un restablecimiento desde el panel). */
export async function deleteAllUserSessions(db: Queryable, userId: string): Promise<number> {
  const result = await db.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
  return result.rowCount ?? 0;
}

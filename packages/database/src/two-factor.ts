import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

/** Estado de la verificación en dos pasos de una cuenta. */
export interface TwoFactorState {
  /** La clave (también mientras se configura, antes de confirmarla). */
  secret: string | null;
  /** Cuándo se activó: null si está desactivada o a medio configurar. */
  enabledAt: Date | null;
  /** Último paso de tiempo aceptado (un código no vale dos veces). */
  lastStep: number | null;
  /** Códigos de recuperación sin usar. */
  recoveryCodesLeft: number;
}

export async function getTwoFactor(db: Queryable, userId: string): Promise<TwoFactorState | null> {
  const result = await db.query<{ secret: string | null; enabledAt: Date | null; lastStep: string | null; recoveryLeft: number }>(
    `SELECT u.totp_secret AS secret, u.totp_enabled_at AS "enabledAt", u.totp_last_step AS "lastStep",
            (SELECT count(*)::int FROM user_recovery_codes r WHERE r.user_id = u.id AND r.used_at IS NULL) AS "recoveryLeft"
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { secret: row.secret, enabledAt: row.enabledAt, lastStep: row.lastStep === null ? null : Number(row.lastStep), recoveryCodesLeft: row.recoveryLeft };
}

/** Empieza a configurarla: guarda una clave nueva, todavía sin activar. No toca una ya activa. */
export async function startTwoFactorSetup(db: Queryable, userId: string, secret: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE users SET totp_secret = $2, totp_last_step = NULL, updated_at = now() WHERE id = $1 AND totp_enabled_at IS NULL`,
    [userId, secret],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * La activa (tras comprobar el primer código, cuyo paso ya no valdrá) y guarda los códigos de
 * recuperación nuevos, sustituyendo los que hubiera.
 */
export async function enableTwoFactor(pool: Pool, userId: string, input: { step: number; recoveryCodeHashes: string[] }): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    const updated = await client.query(
      `UPDATE users SET totp_enabled_at = now(), totp_last_step = $2, updated_at = now()
        WHERE id = $1 AND totp_secret IS NOT NULL AND totp_enabled_at IS NULL`,
      [userId, input.step],
    );
    if ((updated.rowCount ?? 0) === 0) return false;
    await client.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [userId]);
    await client.query(
      `INSERT INTO user_recovery_codes (user_id, code_hash) SELECT $1, unnest($2::text[])`,
      [userId, input.recoveryCodeHashes],
    );
    return true;
  });
}

/** La quita del todo: clave, estado y códigos de recuperación. */
export async function disableTwoFactor(db: Queryable, userId: string): Promise<boolean> {
  const result = await db.query(
    `WITH codes AS (DELETE FROM user_recovery_codes WHERE user_id = $1)
     UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, updated_at = now()
      WHERE id = $1 AND totp_secret IS NOT NULL`,
    [userId],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Da por usado un paso de tiempo: true solo si es posterior al último aceptado. Así, aunque alguien
 * viera un código, no podría volver a usarlo (ni dos peticiones a la vez con el mismo).
 */
export async function claimTotpStep(db: Queryable, userId: string, step: number): Promise<boolean> {
  const result = await db.query(
    `UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_enabled_at IS NOT NULL AND (totp_last_step IS NULL OR totp_last_step < $2)`,
    [userId, step],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Gasta un código de recuperación: true si existía y no se había usado. */
export async function useRecoveryCode(db: Queryable, userId: string, codeHash: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE user_recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
    [userId, codeHash],
  );
  return (result.rowCount ?? 0) > 0;
}

import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { isLocalDatabaseUrl } from './local-url';
import { runMigrations } from './migrate';

export interface TempDatabase {
  pool: Pool;
  drop: () => Promise<void>;
}

/**
 * Crea una base de datos temporal con todas las migraciones aplicadas (o vacía, con
 * migrate: false), para
 * pruebas de integración. Devuelve la razón si no hay PostgreSQL.
 *
 * Solo trabaja contra un PostgreSQL de esta misma máquina: si DATABASE_URL apunta a un servidor
 * remoto (por ejemplo Neon, que es producción) las pruebas de base de datos se saltan en vez de
 * llenarlo de bases temporales. Para forzarlo a propósito, GOBLINS_TEST_ALLOW_REMOTE=1.
 */
export async function createTempDatabase(
  adminUrl: string | undefined,
  options: { migrate?: boolean } = {},
): Promise<{ db: TempDatabase; skipReason?: undefined } | { db?: undefined; skipReason: string }> {
  if (!adminUrl) return { skipReason: 'DATABASE_URL no definida' };
  if (!isLocalDatabaseUrl(adminUrl) && process.env.GOBLINS_TEST_ALLOW_REMOTE !== '1') {
    return {
      skipReason:
        'DATABASE_URL apunta a un servidor remoto: las pruebas solo usan PostgreSQL local (pnpm docker:up). Para forzarlo: GOBLINS_TEST_ALLOW_REMOTE=1',
    };
  }
  const name = `goblins_test_${randomBytes(4).toString('hex')}`;
  const admin = new Pool({ connectionString: adminUrl, max: 1, connectionTimeoutMillis: 2_000 });
  let pool: Pool | undefined;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    pool = new Pool({ connectionString: url.toString(), max: 4 });
    if (options.migrate !== false) await runMigrations(pool);
  } catch (error) {
    await pool?.end().catch(() => undefined);
    await admin.end().catch(() => undefined);
    return { skipReason: `PostgreSQL no disponible: ${(error as Error).message}` };
  }
  return {
    db: {
      pool,
      drop: async () => {
        await pool!.end();
        await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => undefined);
        await admin.end();
      },
    },
  };
}

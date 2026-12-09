import { createReadStream } from 'node:fs';
import * as path from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { describeError, loadRootEnv, parseDatabaseUrl } from '@goblins/core';
import { restoreBackup } from './backup';
import { createPool } from './client';

/**
 * pnpm db:restore <archivo>: restaura una copia descargada del panel central (.jsonl.gz o .jsonl)
 * en la base de datos de DATABASE_URL, que debe estar vacía.
 */
async function main(): Promise<void> {
  const arg = process.argv.slice(2).find((value) => value !== '--');
  if (!arg) throw new Error('Uso: pnpm db:restore <archivo de la copia>');
  // pnpm ejecuta el script desde packages/database: la ruta se toma desde donde se lanzó.
  const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), arg);
  loadRootEnv();
  const pool = createPool(parseDatabaseUrl(process.env));
  try {
    const input = createReadStream(file);
    const stream = file.endsWith('.gz') ? input.pipe(createGunzip()) : input;
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    const result = await restoreBackup(pool, lines, { log: (message) => console.log(`[restaurar] ${message}`) });
    const total = Object.values(result.filas).reduce((sum, n) => sum + n, 0);
    console.log(`[restaurar] listo: copia del ${result.creada}, ${total} filas en ${Object.keys(result.filas).length} tablas.`);
    if (result.migracionesDespues.length) console.log(`[restaurar] migraciones nuevas aplicadas después: ${result.migracionesDespues.join(', ')}`);
    console.log('[restaurar] Las sesiones no se copian: todo el mundo tendrá que volver a iniciar sesión.');
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[restaurar] ${describeError(error)}`);
  process.exitCode = 1;
});

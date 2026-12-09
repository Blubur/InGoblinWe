import { createWriteStream } from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { describeError, loadRootEnv, parseDatabaseUrl } from '@goblins/core';
import { backupLines } from './backup';
import { createPool } from './client';

/**
 * pnpm db:backup [archivo]: guarda una copia de toda la plataforma (la de DATABASE_URL), igual
 * que la que se descarga del panel central. Sin archivo: goblins-copia-<fecha>.jsonl.gz.
 */
async function main(): Promise<void> {
  loadRootEnv();
  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const arg = process.argv.slice(2).find((value) => value !== '--') ?? `goblins-copia-${stamp}.jsonl.gz`;
  // pnpm ejecuta el script desde packages/database: la ruta se toma desde donde se lanzó.
  const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), arg);
  const pool = createPool(parseDatabaseUrl(process.env));
  try {
    const steps = file.endsWith('.gz') ? [createGzip()] : [];
    await pipeline(Readable.from(backupLines(pool, now)), ...steps, createWriteStream(file));
    console.log(`[copia] guardada en ${file}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[copia] ${describeError(error)}`);
  process.exitCode = 1;
});

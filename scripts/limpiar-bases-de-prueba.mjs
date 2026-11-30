#!/usr/bin/env node
// Borra las bases temporales de las pruebas (goblins_test_xxxxxxxx) que hayan quedado sin borrar.
//
//   pnpm db:clean-test          solo lista lo que borraría
//   pnpm db:clean-test --yes    las borra
//
// Usa DATABASE_URL del entorno o, si no está, la del .env de la raíz. Nunca imprime la cadena de
// conexión, solo el servidor. Solo toca bases cuyo nombre es exactamente goblins_test_ + 8 hex.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../packages/database/package.json', import.meta.url));
const { Pool } = require('pg');

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    const match = /^DATABASE_URL=(.*)$/m.exec(env);
    return match ? match[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined;
  } catch {
    return undefined;
  }
}

const url = databaseUrl();
if (!url) {
  console.error('No hay DATABASE_URL ni en el entorno ni en .env');
  process.exit(1);
}

let host = '(desconocido)';
try {
  host = new URL(url).hostname;
} catch {
  // la cadena no es una URL; pg dará el error de conexión
}

const confirmed = process.argv.includes('--yes');
const pool = new Pool({ connectionString: url, max: 1 });

function mb(bytes) {
  return (Number(bytes) / 1024 / 1024).toFixed(0);
}

try {
  const { rows } = await pool.query(
    `SELECT datname, pg_database_size(datname) AS bytes
       FROM pg_database
      WHERE datname ~ '^goblins_test_[0-9a-f]{8}$'
      ORDER BY datname`,
  );
  const total = rows.reduce((sum, row) => sum + Number(row.bytes), 0);
  console.log(`Servidor: ${host}`);
  console.log(`Bases de prueba encontradas: ${rows.length} (≈ ${mb(total)} MB)`);
  if (rows.length === 0) process.exit(0);

  if (!confirmed) {
    console.log('No se ha borrado nada. Para borrarlas: pnpm db:clean-test --yes');
    process.exit(0);
  }

  let dropped = 0;
  const failed = [];
  for (const { datname } of rows) {
    try {
      // El nombre ya está validado por la expresión regular de arriba.
      await pool.query(`DROP DATABASE IF EXISTS ${datname} WITH (FORCE)`);
      dropped += 1;
    } catch (error) {
      failed.push(`${datname}: ${error.message}`);
    }
  }
  console.log(`Borradas: ${dropped} de ${rows.length}`);
  if (failed.length > 0) {
    console.error(`No se pudieron borrar ${failed.length}:`);
    for (const line of failed.slice(0, 5)) console.error(`  ${line}`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}

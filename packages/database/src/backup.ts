import type { Pool, PoolClient } from 'pg';
import { runMigrations } from './migrate';

/**
 * Copias de seguridad de toda la plataforma, sin pg_dump (Railway no lo tiene): un archivo de
 * texto JSON Lines (normalmente comprimido con gzip) que se lee y escribe por partes.
 *
 * Formato (una línea JSON por renglón):
 *   {"formato":"goblins-copia","version":1,"creada":"…","migraciones":["0001_…", …]}
 *   {"tabla":"users","columnas":["id","email",…]}
 *   {…fila de users…}
 *   …
 *   {"fin":true,"filas":{"users":12,…}}
 *
 * Las tablas van en orden (primero las que otras referencian) y las filas de una tabla que se
 * referencia a sí misma (foros con subforos), con los padres antes que los hijos. La línea final
 * permite saber si el archivo se cortó.
 */

export const BACKUP_FORMAT = 'goblins-copia';
export const BACKUP_VERSION = 1;

/**
 * Lo que no se copia: sesiones abiertas, enlaces de un solo uso (restablecer contraseña,
 * verificar el correo) e intentos fallidos de inicio de sesión. Tras restaurar, todo el mundo
 * vuelve a iniciar sesión.
 */
export const BACKUP_EXCLUDED_TABLES = ['schema_migrations', 'sessions', 'password_resets', 'email_verifications', 'login_failures'];

const BATCH = 500;

export interface BackupTable {
  name: string;
  /** Columnas que se copian (las generadas se calculan solas al restaurar). */
  columns: string[];
  /** Clave primaria con su tipo, para leer por tandas. */
  primaryKey: { name: string; type: string }[];
  /** Columnas que apuntan a la propia tabla: [columna, columna referenciada]. */
  selfReferences: [string, string][];
}

export interface BackupHeader {
  formato: typeof BACKUP_FORMAT;
  version: number;
  creada: string;
  migraciones: string[];
}

type Queryable = Pick<Pool, 'query'>;

function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Las tablas de la plataforma, en el orden en que hay que restaurarlas. */
export async function backupTables(db: Queryable): Promise<BackupTable[]> {
  const tables = await db.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND NOT (c.relname = ANY($1::text[]))
      ORDER BY c.relname`,
    [BACKUP_EXCLUDED_TABLES],
  );
  const names = tables.rows.map((row) => row.name);
  const columns = await db.query<{ table: string; name: string }>(
    `SELECT a.attrelid::regclass::text AS "table", a.attname AS name
       FROM pg_attribute a
      WHERE a.attrelid = ANY(SELECT (quote_ident(n))::regclass FROM unnest($1::text[]) n)
        AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      ORDER BY a.attrelid, a.attnum`,
    [names],
  );
  const keys = await db.query<{ table: string; name: string; type: string }>(
    `SELECT i.indrelid::regclass::text AS "table", a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type
       FROM pg_index i
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indisprimary AND i.indrelid = ANY(SELECT (quote_ident(n))::regclass FROM unnest($1::text[]) n)
      ORDER BY i.indrelid, k.ord`,
    [names],
  );
  const foreign = await db.query<{ child: string; parent: string; columns: string[]; refs: string[] }>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.o) AS columns,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.o) AS refs
       FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
  );

  const byName = new Map<string, BackupTable>(
    names.map((name) => [name, { name, columns: [], primaryKey: [], selfReferences: [] }]),
  );
  for (const row of columns.rows) byName.get(row.table)?.columns.push(row.name);
  for (const row of keys.rows) byName.get(row.table)?.primaryKey.push({ name: row.name, type: row.type });

  const parents = new Map<string, Set<string>>(names.map((name) => [name, new Set()]));
  for (const fk of foreign.rows) {
    if (!byName.has(fk.child)) continue;
    if (fk.child === fk.parent) {
      // Solo interesan las columnas que de verdad cambian (en los foros, parent_forum_id → id).
      fk.columns.forEach((column, i) => {
        if (column !== fk.refs[i]) byName.get(fk.child)!.selfReferences.push([column, fk.refs[i]!]);
      });
      continue;
    }
    if (!byName.has(fk.parent)) {
      throw new Error(`La tabla ${fk.child} apunta a ${fk.parent}, que no entra en la copia`);
    }
    parents.get(fk.child)!.add(fk.parent);
  }
  for (const table of byName.values()) {
    if (table.primaryKey.length === 0) throw new Error(`La tabla ${table.name} no tiene clave primaria`);
  }

  // Orden topológico (a igualdad, alfabético).
  const ordered: BackupTable[] = [];
  const done = new Set<string>();
  while (ordered.length < names.length) {
    const next = names.find((name) => !done.has(name) && [...parents.get(name)!].every((parent) => done.has(parent)));
    if (!next) throw new Error('Las tablas se referencian en círculo; no se pueden ordenar');
    done.add(next);
    ordered.push(byName.get(next)!);
  }
  return ordered;
}

/** Ordena las filas para que cada una vaya después de la fila a la que apunta. */
function parentsFirst(rows: Record<string, unknown>[], references: [string, string][]): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  const placed = new Set<Record<string, unknown>>();
  const keyOf = (row: Record<string, unknown>, column: string) => JSON.stringify(row[column]);
  let pending = rows;
  while (pending.length > 0) {
    const ready = pending.filter((row) =>
      references.every(([column, ref]) => {
        if (row[column] === null || row[column] === undefined) return true;
        const parent = rows.find((other) => keyOf(other, ref) === keyOf(row, column) && other !== row);
        return !parent || placed.has(parent);
      }),
    );
    if (ready.length === 0) throw new Error('Filas que se referencian en círculo');
    for (const row of ready) {
      placed.add(row);
      result.push(row);
    }
    pending = pending.filter((row) => !placed.has(row));
  }
  return result;
}

async function* tableRows(client: PoolClient, table: BackupTable): AsyncGenerator<Record<string, unknown>> {
  const from = ident(table.name);
  if (table.selfReferences.length > 0) {
    const all = await client.query<{ r: Record<string, unknown> }>(`SELECT to_jsonb(t) AS r FROM ${from} t`);
    yield* parentsFirst(
      all.rows.map((row) => row.r),
      table.selfReferences,
    );
    return;
  }
  const key = table.primaryKey.map((column) => `t.${ident(column.name)}`).join(', ');
  const keyText = table.primaryKey.map((column, i) => `t.${ident(column.name)}::text AS k${i}`).join(', ');
  const after = table.primaryKey.map((column, i) => `$${i + 1}::${column.type}`).join(', ');
  let last: string[] | undefined;
  for (;;) {
    const result = await client.query<Record<string, unknown> & { r: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS r, ${keyText} FROM ${from} t
        ${last ? `WHERE (${key}) > (${after})` : ''}
        ORDER BY ${key} LIMIT ${BATCH}`,
      last ?? [],
    );
    for (const row of result.rows) yield row.r;
    if (result.rows.length < BATCH) return;
    const lastRow = result.rows[result.rows.length - 1]!;
    last = table.primaryKey.map((_, i) => String(lastRow[`k${i}`]));
  }
}

/**
 * Las líneas de una copia de toda la plataforma, de una vez (una sola transacción de solo
 * lectura: lo que se escriba mientras tanto no entra a medias). Cada línea acaba en «\n».
 */
export async function* backupLines(pool: Pool, now: Date = new Date()): AsyncGenerator<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const migrations = await client.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
    const header: BackupHeader = {
      formato: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      creada: now.toISOString(),
      migraciones: migrations.rows.map((row) => row.name),
    };
    yield `${JSON.stringify(header)}\n`;
    const counts: Record<string, number> = {};
    for (const table of await backupTables(client)) {
      yield `${JSON.stringify({ tabla: table.name, columnas: table.columns })}\n`;
      let count = 0;
      for await (const row of tableRows(client, table)) {
        count++;
        yield `${JSON.stringify(row)}\n`;
      }
      counts[table.name] = count;
    }
    yield `${JSON.stringify({ fin: true, filas: counts })}\n`;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export interface RestoreResult {
  creada: string;
  filas: Record<string, number>;
  migracionesDespues: string[];
}

/**
 * Restaura una copia en una base de datos **vacía**: aplica las migraciones que tenía la copia,
 * mete los datos (sin disparadores, para que no se dupliquen cosas como las secciones del perfil),
 * pone los contadores en su sitio y aplica después las migraciones más nuevas que tenga el código.
 * Si algo falla, no queda nada de los datos a medias (todo va en una transacción).
 */
export async function restoreBackup(
  pool: Pool,
  lines: AsyncIterable<string>,
  options: { log?: (message: string) => void } = {},
): Promise<RestoreResult> {
  const log = options.log ?? (() => undefined);
  const iterator = lines[Symbol.asyncIterator]();
  const nextLine = async (): Promise<string | undefined> => {
    for (;;) {
      const { value, done } = await iterator.next();
      if (done) return undefined;
      if (value.trim()) return value;
    }
  };

  const first = await nextLine();
  let header: BackupHeader;
  try {
    header = JSON.parse(first ?? '');
  } catch {
    throw new Error('El archivo no es una copia de Goblins');
  }
  if (header.formato !== BACKUP_FORMAT) throw new Error('El archivo no es una copia de Goblins');
  if (header.version !== BACKUP_VERSION) throw new Error(`Versión de copia no admitida: ${header.version}`);

  const existing = await pool.query<{ exists: boolean }>(`SELECT to_regclass('public.users') IS NOT NULL AS exists`);
  if (existing.rows[0]?.exists) {
    const used = await pool.query<{ used: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM communities) AS used`,
    );
    if (used.rows[0]?.used) throw new Error('La base de datos de destino no está vacía: restaura en una base nueva');
  }

  const lastMigration = header.migraciones[header.migraciones.length - 1];
  if (lastMigration) {
    log(`aplicando las migraciones de la copia (hasta ${lastMigration})`);
    await runMigrations(pool, { until: lastMigration, log });
  }
  const applied = await pool.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
  const missing = header.migraciones.filter((name) => !applied.rows.some((row) => row.name === name));
  if (missing.length > 0) {
    throw new Error(`La copia es de una versión más nueva de Goblins (faltan ${missing.join(', ')}): actualiza el código antes de restaurar`);
  }

  const client = await pool.connect();
  const counts: Record<string, number> = {};
  let end: { fin: true; filas: Record<string, number> } | undefined;
  const tables = new Map((await backupTables(client)).map((table) => [table.name, table]));
  try {
    await client.query('BEGIN');
    for (const table of tables.values()) await client.query(`ALTER TABLE ${ident(table.name)} DISABLE TRIGGER USER`);
    // Las migraciones siembran algunas filas (ajustes de la plataforma…): la copia las trae.
    await client.query(`TRUNCATE ${[...tables.keys()].map(ident).join(', ')} CASCADE`);

    let current: { name: string; columns: string[] } | undefined;
    let batch: unknown[] = [];
    const flush = async () => {
      if (!current || batch.length === 0) return;
      const list = current.columns.map(ident).join(', ');
      await client.query(
        `INSERT INTO ${ident(current.name)} (${list}) OVERRIDING SYSTEM VALUE
         SELECT ${list} FROM jsonb_populate_recordset(NULL::${ident(current.name)}, $1::jsonb)`,
        [JSON.stringify(batch)],
      );
      counts[current.name] = (counts[current.name] ?? 0) + batch.length;
      batch = [];
    };

    for (let line = await nextLine(); line !== undefined; line = await nextLine()) {
      const value = JSON.parse(line) as Record<string, unknown>;
      if (value.fin === true && value.filas && typeof value.filas === 'object' && !('tabla' in value)) {
        await flush();
        end = value as typeof end;
        break;
      }
      if (typeof value.tabla === 'string' && Array.isArray(value.columnas) && Object.keys(value).length === 2) {
        await flush();
        const table = tables.get(value.tabla);
        if (!table) throw new Error(`La copia trae la tabla ${value.tabla}, que no existe en esta versión`);
        // Solo las columnas que existen a la vez en la copia y en la tabla.
        const columns = (value.columnas as string[]).filter((column) => table.columns.includes(column));
        current = { name: table.name, columns };
        counts[table.name] = 0;
        log(`restaurando ${table.name}`);
        continue;
      }
      if (!current) throw new Error('Copia mal formada: filas antes de la primera tabla');
      batch.push(value);
      if (batch.length >= BATCH) await flush();
    }
    if (!end) throw new Error('La copia está incompleta (se cortó antes del final)');
    for (const [name, expected] of Object.entries(end.filas)) {
      if ((counts[name] ?? 0) !== expected) throw new Error(`La copia está dañada: en ${name} se esperaban ${expected} filas y hay ${counts[name] ?? 0}`);
    }

    for (const table of tables.values()) await client.query(`ALTER TABLE ${ident(table.name)} ENABLE TRIGGER USER`);
    // Contadores (columnas serial o identity) a continuación del valor más alto restaurado.
    const sequences = await client.query<{ table: string; column: string; sequence: string }>(
      `SELECT c.relname AS "table", a.attname AS "column", pg_get_serial_sequence(quote_ident(c.relname), a.attname) AS sequence
         FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
          AND pg_get_serial_sequence(quote_ident(c.relname), a.attname) IS NOT NULL`,
    );
    for (const row of sequences.rows) {
      await client.query(
        `SELECT setval($1::regclass, COALESCE((SELECT max(${ident(row.column)}) FROM ${ident(row.table)}), 0) + 1, false)`,
        [row.sequence],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const after = await runMigrations(pool, { log });
  return { creada: header.creada, filas: counts, migracionesDespues: after.applied };
}

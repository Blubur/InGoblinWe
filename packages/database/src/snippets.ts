import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/** Tope de códigos guardados por cuenta. */
export const MAX_SNIPPETS = 200;

export interface Snippet {
  id: string;
  name: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

const COLUMNS = `id, name, body, created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function listSnippets(db: Queryable, userId: string): Promise<Snippet[]> {
  const result = await db.query<Snippet>(
    `SELECT ${COLUMNS} FROM user_snippets WHERE user_id = $1 ORDER BY lower(name), id`,
    [userId],
  );
  return result.rows;
}

/** Guarda un código nuevo. null si ya hay MAX_SNIPPETS. */
export async function createSnippet(db: Queryable, userId: string, input: { name: string; body: string }): Promise<Snippet | null> {
  const result = await db.query<Snippet>(
    `INSERT INTO user_snippets (user_id, name, body)
     SELECT $1, $2, $3
      WHERE (SELECT count(*) FROM user_snippets WHERE user_id = $1) < $4
     RETURNING ${COLUMNS}`,
    [userId, input.name, input.body, MAX_SNIPPETS],
  );
  return result.rows[0] ?? null;
}

export async function updateSnippet(
  db: Queryable,
  userId: string,
  id: string,
  changes: { name?: string; body?: string },
): Promise<Snippet | null> {
  const result = await db.query<Snippet>(
    `UPDATE user_snippets SET name = COALESCE($3, name), body = COALESCE($4, body), updated_at = now()
      WHERE user_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [userId, id, changes.name ?? null, changes.body ?? null],
  );
  return result.rows[0] ?? null;
}

export async function deleteSnippet(db: Queryable, userId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM user_snippets WHERE user_id = $1 AND id = $2`, [userId, id]);
  return (result.rowCount ?? 0) > 0;
}

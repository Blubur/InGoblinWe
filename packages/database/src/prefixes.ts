import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

export interface TopicPrefix {
  id: string;
  name: string;
  color: string;
  position: number;
}

const COLUMNS = `id, name, color, position`;

export async function listTopicPrefixes(db: Queryable, communityId: string): Promise<TopicPrefix[]> {
  const result = await db.query<TopicPrefix>(
    `SELECT ${COLUMNS} FROM topic_prefixes WHERE community_id = $1 ORDER BY position, lower(name), id`,
    [communityId],
  );
  return result.rows;
}

export async function findTopicPrefix(db: Queryable, communityId: string, id: string): Promise<TopicPrefix | null> {
  const result = await db.query<TopicPrefix>(`SELECT ${COLUMNS} FROM topic_prefixes WHERE community_id = $1 AND id = $2`, [
    communityId,
    id,
  ]);
  return result.rows[0] ?? null;
}

export type SavePrefixResult = { ok: true; prefix: TopicPrefix } | { ok: false; reason: 'duplicate' | 'not_found' };

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

export async function createTopicPrefix(
  db: Queryable,
  communityId: string,
  input: { name: string; color?: string; position?: number },
): Promise<SavePrefixResult> {
  try {
    const result = await db.query<TopicPrefix>(
      `INSERT INTO topic_prefixes (community_id, name, color, position)
       VALUES ($1, $2, COALESCE($3, '#4f7f63'), COALESCE($4, 0)) RETURNING ${COLUMNS}`,
      [communityId, input.name, input.color ?? null, input.position ?? null],
    );
    return { ok: true, prefix: result.rows[0]! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function updateTopicPrefix(
  db: Queryable,
  communityId: string,
  id: string,
  changes: { name?: string; color?: string; position?: number },
): Promise<SavePrefixResult> {
  try {
    const result = await db.query<TopicPrefix>(
      `UPDATE topic_prefixes
          SET name = COALESCE($3, name), color = COALESCE($4, color), position = COALESCE($5, position)
        WHERE community_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
      [communityId, id, changes.name ?? null, changes.color ?? null, changes.position ?? null],
    );
    return result.rows[0] ? { ok: true, prefix: result.rows[0] } : { ok: false, reason: 'not_found' };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

/** Borra un prefijo; los temas que lo llevaban se quedan sin prefijo. */
export async function deleteTopicPrefix(db: Queryable, communityId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM topic_prefixes WHERE community_id = $1 AND id = $2`, [communityId, id]);
  return (result.rowCount ?? 0) > 0;
}

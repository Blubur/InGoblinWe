import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/**
 * Leídos y no leídos. Cada persona guarda, por tema, el seq del último mensaje que ha visto
 * (solo avanza). «Marcar todo como leído» guarda una fecha: lo que tuvo actividad antes cuenta
 * como leído.
 */

/** Marca como leído hasta ese mensaje (si es del tema). No retrocede nunca. */
export async function markTopicRead(
  db: Queryable,
  communityId: string,
  userId: string,
  topicId: string,
  postId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO topic_reads (community_id, user_id, topic_id, last_read_seq)
     SELECT $1, $2, $3, p.seq FROM posts p
      WHERE p.community_id = $1 AND p.topic_id = $3 AND p.id = $4
     ON CONFLICT (community_id, user_id, topic_id)
     DO UPDATE SET last_read_seq = GREATEST(topic_reads.last_read_seq, EXCLUDED.last_read_seq), read_at = now()`,
    [communityId, userId, topicId, postId],
  );
}

/** Marca como leído todo lo que hay ahora en la comunidad. */
export async function markAllRead(db: Queryable, communityId: string, userId: string): Promise<void> {
  await db.query(
    `INSERT INTO community_read_marks (community_id, user_id) VALUES ($1, $2)
     ON CONFLICT (community_id, user_id) DO UPDATE SET marked_at = now()`,
    [communityId, userId],
  );
}

/** Qué temas de la lista tienen mensajes sin leer para esa persona. */
export async function listUnreadTopicIds(
  db: Queryable,
  communityId: string,
  userId: string,
  topicIds: string[],
): Promise<Set<string>> {
  if (topicIds.length === 0) return new Set();
  const result = await db.query<{ id: string }>(
    `SELECT t.id
       FROM topics t
       LEFT JOIN topic_reads r ON r.community_id = t.community_id AND r.topic_id = t.id AND r.user_id = $2
       LEFT JOIN community_read_marks m ON m.community_id = t.community_id AND m.user_id = $2
      WHERE t.community_id = $1 AND t.id = ANY($3::uuid[])
        AND EXISTS (
          SELECT 1 FROM posts p
           WHERE p.community_id = t.community_id AND p.topic_id = t.id
             AND p.seq > COALESCE(r.last_read_seq, 0)
             AND p.created_at > COALESCE(m.marked_at, '-infinity'::timestamptz)
        )`,
    [communityId, userId, topicIds],
  );
  return new Set(result.rows.map((row) => row.id));
}

/** El primer mensaje sin leer de un tema, o null si está todo leído. */
export async function findFirstUnreadPostId(
  db: Queryable,
  communityId: string,
  userId: string,
  topicId: string,
): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT p.id
       FROM posts p
       LEFT JOIN topic_reads r ON r.community_id = p.community_id AND r.topic_id = p.topic_id AND r.user_id = $2
       LEFT JOIN community_read_marks m ON m.community_id = p.community_id AND m.user_id = $2
      WHERE p.community_id = $1 AND p.topic_id = $3
        AND p.seq > COALESCE(r.last_read_seq, 0)
        AND p.created_at > COALESCE(m.marked_at, '-infinity'::timestamptz)
      ORDER BY p.seq
      LIMIT 1`,
    [communityId, userId, topicId],
  );
  return result.rows[0]?.id ?? null;
}

/** En qué tema está un mensaje y cuántos mensajes tiene delante (para saber su página). */
export async function findPostPosition(
  db: Queryable,
  communityId: string,
  postId: string,
): Promise<{ topicId: string; index: number } | null> {
  const result = await db.query<{ topicId: string; index: number }>(
    `SELECT p.topic_id AS "topicId",
            (SELECT count(*)::int FROM posts x
              WHERE x.community_id = p.community_id AND x.topic_id = p.topic_id AND x.seq < p.seq) AS index
       FROM posts p
      WHERE p.community_id = $1 AND p.id = $2`,
    [communityId, postId],
  );
  return result.rows[0] ?? null;
}

import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

// ---------- Suscripciones ----------

export async function subscribeToTopic(db: Queryable, communityId: string, userId: string, topicId: string): Promise<void> {
  await db.query(
    `INSERT INTO topic_subscriptions (community_id, user_id, topic_id) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [communityId, userId, topicId],
  );
}

export async function unsubscribeFromTopic(db: Queryable, communityId: string, userId: string, topicId: string): Promise<void> {
  await db.query(`DELETE FROM topic_subscriptions WHERE community_id = $1 AND user_id = $2 AND topic_id = $3`, [
    communityId,
    userId,
    topicId,
  ]);
}

export async function isSubscribedToTopic(db: Queryable, communityId: string, userId: string, topicId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM topic_subscriptions WHERE community_id = $1 AND user_id = $2 AND topic_id = $3`,
    [communityId, userId, topicId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listTopicSubscriberIds(db: Queryable, communityId: string, topicId: string): Promise<string[]> {
  const result = await db.query<{ userId: string }>(
    `SELECT user_id AS "userId" FROM topic_subscriptions WHERE community_id = $1 AND topic_id = $2`,
    [communityId, topicId],
  );
  return result.rows.map((row) => row.userId);
}

/** Autores de unos mensajes de la comunidad (los que aún tienen autor). */
export async function findPostAuthorIds(db: Queryable, communityId: string, postIds: string[]): Promise<string[]> {
  if (postIds.length === 0) return [];
  const result = await db.query<{ authorId: string }>(
    `SELECT DISTINCT author_id AS "authorId" FROM posts
      WHERE community_id = $1 AND id = ANY($2::uuid[]) AND author_id IS NOT NULL AND deleted_at IS NULL`,
    [communityId, postIds],
  );
  return result.rows.map((row) => row.authorId);
}

// ---------- Avisos ----------

/**
 * reply, mention, quote: del foro. private_message: mensajes privados. report: reporte nuevo para
 * quien lo puede atender. moderation: a la persona sancionada o advertida. inventory: ha recibido
 * un artículo (entrega o regalo).
 */
export type NotificationKind = 'reply' | 'mention' | 'quote' | 'private_message' | 'report' | 'moderation' | 'inventory' | 'library';

/** Avisos del foro (los demás se crean con notifyPrivateMessage, notifyReport y notifySanction). */
export interface NewNotification {
  userId: string;
  kind: 'reply' | 'mention' | 'quote';
  topicId: string;
  postId: string;
  actorId: string | null;
}

export interface Notification {
  id: string;
  kind: NotificationKind;
  /** Del foro: tema y mensaje (null en los de mensajes privados). */
  topicId: string | null;
  topicTitle: string | null;
  postId: string | null;
  /** De mensajes privados: conversación y último mensaje (null en los del foro). */
  conversationId: string | null;
  conversationSubject: string | null;
  messageId: string | null;
  /** De moderación: el reporte (report) o la sanción (moderation); null en los demás. */
  reportId: string | null;
  sanctionId: string | null;
  /** Texto de los avisos de moderación e inventario ('' en los demás). */
  details: string;
  actorId: string | null;
  actorName: string | null;
  createdAt: Date;
  readAt: Date | null;
}

/**
 * Crea avisos. Si ya había uno para esa persona y ese mensaje, se queda el más importante
 * (mención > cita > respuesta).
 */
export async function createNotifications(db: Queryable, communityId: string, items: NewNotification[]): Promise<void> {
  if (items.length === 0) return;
  await db.query(
    `INSERT INTO notifications (community_id, user_id, kind, topic_id, post_id, actor_id)
     SELECT $1, x.user_id, x.kind, x.topic_id, x.post_id, x.actor_id
       FROM unnest($2::uuid[], $3::text[], $4::uuid[], $5::uuid[], $6::uuid[])
            AS x(user_id, kind, topic_id, post_id, actor_id)
     ON CONFLICT (community_id, user_id, post_id) DO UPDATE
       SET kind = CASE
         WHEN 'mention' IN (notifications.kind, EXCLUDED.kind) THEN 'mention'
         WHEN 'quote' IN (notifications.kind, EXCLUDED.kind) THEN 'quote'
         ELSE 'reply' END`,
    [
      communityId,
      items.map((item) => item.userId),
      items.map((item) => item.kind),
      items.map((item) => item.topicId),
      items.map((item) => item.postId),
      items.map((item) => item.actorId),
    ],
  );
}

export async function listNotifications(
  db: Queryable,
  communityId: string,
  userId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<Notification[]> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 30), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const result = await db.query<Notification>(
    `SELECT n.id, n.kind, n.topic_id AS "topicId", t.title AS "topicTitle", n.post_id AS "postId",
            n.conversation_id AS "conversationId", c.subject AS "conversationSubject", n.message_id AS "messageId",
            n.report_id AS "reportId", n.sanction_id AS "sanctionId", n.details,
            n.actor_id AS "actorId", u.display_name AS "actorName", n.created_at AS "createdAt", n.read_at AS "readAt"
       FROM notifications n
       LEFT JOIN topics t ON t.community_id = n.community_id AND t.id = n.topic_id
       LEFT JOIN conversations c ON c.community_id = n.community_id AND c.id = n.conversation_id
       LEFT JOIN users u ON u.id = n.actor_id
      WHERE n.community_id = $1 AND n.user_id = $2
      ORDER BY n.created_at DESC, n.id
      LIMIT $3 OFFSET $4`,
    [communityId, userId, limit, offset],
  );
  return result.rows;
}

export async function countUnreadNotifications(db: Queryable, communityId: string, userId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM notifications WHERE community_id = $1 AND user_id = $2 AND read_at IS NULL`,
    [communityId, userId],
  );
  return result.rows[0]?.count ?? 0;
}

/** Marca leído un aviso propio. false si no existe o no es de esa persona. */
export async function markNotificationRead(db: Queryable, communityId: string, userId: string, id: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE notifications SET read_at = COALESCE(read_at, now())
      WHERE community_id = $1 AND user_id = $2 AND id = $3`,
    [communityId, userId, id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function markAllNotificationsRead(db: Queryable, communityId: string, userId: string): Promise<void> {
  await db.query(
    `UPDATE notifications SET read_at = now() WHERE community_id = $1 AND user_id = $2 AND read_at IS NULL`,
    [communityId, userId],
  );
}

// ---------- Avisos de moderación ----------

/** Avisa de un reporte nuevo a quien lo puede atender (uno por persona y reporte). */
export async function notifyReport(
  db: Queryable,
  communityId: string,
  input: { reportId: string; actorId: string | null; details: string; userIds: string[] },
): Promise<void> {
  const recipients = [...new Set(input.userIds)].filter((id) => id !== input.actorId);
  if (recipients.length === 0) return;
  await db.query(
    `INSERT INTO notifications (community_id, user_id, kind, report_id, actor_id, details)
     SELECT $1, x.user_id, 'report', $2, $3, $4 FROM unnest($5::uuid[]) AS x(user_id)
     ON CONFLICT (community_id, user_id, report_id) WHERE report_id IS NOT NULL DO NOTHING`,
    [communityId, input.reportId, input.actorId, input.details.slice(0, 600), recipients],
  );
}

/** Avisa a una persona de una sanción o advertencia. */
export async function notifySanction(
  db: Queryable,
  communityId: string,
  input: { userId: string; sanctionId: string; actorId: string | null; details: string },
): Promise<void> {
  await db.query(
    `INSERT INTO notifications (community_id, user_id, kind, sanction_id, actor_id, details) VALUES ($1, $2, 'moderation', $3, $4, $5)`,
    [communityId, input.userId, input.sanctionId, input.actorId, input.details.slice(0, 600)],
  );
}

/** Avisa a una persona de que ha recibido un artículo (actorId: quien se lo da, o null si fue la administración). */
export async function notifyInventory(
  db: Queryable,
  communityId: string,
  input: { userId: string; actorId: string | null; details: string },
): Promise<void> {
  await db.query(`INSERT INTO notifications (community_id, user_id, kind, actor_id, details) VALUES ($1, $2, 'inventory', $3, $4)`, [
    communityId,
    input.userId,
    input.actorId,
    input.details.slice(0, 600),
  ]);
}

/**
 * Avisa a quien publicó un recurso en la biblioteca de que la plataforma ha revisado su versión.
 * Llega en la comunidad desde la que lo publicó, si sigue siendo miembro (si no, no se avisa).
 */
export async function notifyLibrary(
  db: Queryable,
  communityId: string,
  input: { userId: string; actorId: string | null; details: string },
): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO notifications (community_id, user_id, kind, actor_id, details)
     SELECT $1, $2, 'library', $3, $4
      WHERE EXISTS (SELECT 1 FROM memberships WHERE community_id = $1 AND user_id = $2)`,
    [communityId, input.userId, input.actorId, input.details.slice(0, 600)],
  );
  return (result.rowCount ?? 0) > 0;
}

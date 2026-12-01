import type { Pool } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

const FOREIGN_KEY_VIOLATION = '23503';

/** Tope de participantes por conversación (contando a quien la empieza). */
export const MAX_PARTICIPANTS = 20;

export interface ConversationParticipant {
  userId: string;
  displayName: string;
  avatarUrl: string;
}

export interface Conversation {
  id: string;
  subject: string;
  createdBy: string | null;
  createdAt: Date;
  lastMessageAt: Date;
  /** Si hay mensajes que quien pregunta aún no ha leído. */
  unread: boolean;
  participants: ConversationParticipant[];
}

export interface PrivateMessage {
  id: string;
  conversationId: string;
  authorId: string | null;
  authorName: string | null;
  /** '' si no tiene o si la cuenta ya no existe. */
  authorAvatarUrl: string;
  /** Firma de la cuenta ('' si no tiene). */
  signature: string;
  body: string;
  createdAt: Date;
}

export interface NewConversation {
  createdBy: string;
  subject: string;
  /** Las demás personas (sin quien la empieza). */
  participantIds: string[];
  body: string;
}

export type CreateConversationResult =
  | { ok: true; conversationId: string; messageId: string }
  | { ok: false; reason: 'too_many' | 'no_participants' | 'not_member' };

export type AddParticipantsResult = { ok: true; added: string[] } | { ok: false; reason: 'too_many' | 'not_member' };

function isForeignKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === FOREIGN_KEY_VIOLATION;
}

const CONVERSATION_COLUMNS = `c.id, c.subject, c.created_by AS "createdBy", c.created_at AS "createdAt",
  c.last_message_at AS "lastMessageAt",
  (me.last_read_at IS NULL OR me.last_read_at < c.last_message_at) AS unread,
  (SELECT COALESCE(json_agg(json_build_object('userId', p.user_id, 'displayName', u.display_name, 'avatarUrl', u.avatar_url)
                            ORDER BY p.joined_at, lower(u.display_name)), '[]'::json)
     FROM conversation_participants p JOIN users u ON u.id = p.user_id
    WHERE p.community_id = c.community_id AND p.conversation_id = c.id) AS participants`;

const MESSAGE_COLUMNS = `m.id, m.conversation_id AS "conversationId", m.author_id AS "authorId", u.display_name AS "authorName",
  COALESCE(u.avatar_url, '') AS "authorAvatarUrl", COALESCE(u.signature, '') AS signature, m.body, m.created_at AS "createdAt"`;

function uniqueOthers(ids: string[], self: string): string[] {
  return [...new Set(ids)].filter((id) => id !== self);
}

/**
 * Empieza una conversación con su primer mensaje. Quien la empieza la tiene leída; las demás
 * personas deben ser miembros de la comunidad.
 */
export async function createConversation(
  pool: Pool,
  communityId: string,
  input: NewConversation,
): Promise<CreateConversationResult> {
  const others = uniqueOthers(input.participantIds, input.createdBy);
  if (others.length === 0) return { ok: false, reason: 'no_participants' };
  if (others.length + 1 > MAX_PARTICIPANTS) return { ok: false, reason: 'too_many' };
  try {
    return await withTransaction(pool, async (client) => {
      const conversation = await client.query<{ id: string }>(
        `INSERT INTO conversations (community_id, subject, created_by) VALUES ($1, $2, $3) RETURNING id`,
        [communityId, input.subject, input.createdBy],
      );
      const conversationId = conversation.rows[0]!.id;
      await client.query(
        `INSERT INTO conversation_participants (community_id, conversation_id, user_id, last_read_at)
         SELECT $1, $2, x.user_id, CASE WHEN x.user_id = $3 THEN now() END
           FROM unnest($4::uuid[]) AS x(user_id)`,
        [communityId, conversationId, input.createdBy, [input.createdBy, ...others]],
      );
      const message = await client.query<{ id: string }>(
        `INSERT INTO private_messages (community_id, conversation_id, author_id, body) VALUES ($1, $2, $3, $4) RETURNING id`,
        [communityId, conversationId, input.createdBy, input.body],
      );
      return { ok: true as const, conversationId, messageId: message.rows[0]!.id };
    });
  } catch (error) {
    if (isForeignKey(error)) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

/** Conversaciones en las que participa una persona, la más reciente primero. */
export async function listConversations(
  db: Queryable,
  communityId: string,
  userId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<Conversation[]> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const result = await db.query<Conversation>(
    `SELECT ${CONVERSATION_COLUMNS}
       FROM conversation_participants me
       JOIN conversations c ON c.community_id = me.community_id AND c.id = me.conversation_id
      WHERE me.community_id = $1 AND me.user_id = $2
      ORDER BY c.last_message_at DESC, c.id
      LIMIT $3 OFFSET $4`,
    [communityId, userId, limit, offset],
  );
  return result.rows;
}

export async function countConversations(db: Queryable, communityId: string, userId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM conversation_participants WHERE community_id = $1 AND user_id = $2`,
    [communityId, userId],
  );
  return result.rows[0]?.count ?? 0;
}

/** La conversación, solo si esa persona participa en ella (si no, null: como si no existiera). */
export async function findConversation(
  db: Queryable,
  communityId: string,
  conversationId: string,
  userId: string,
): Promise<Conversation | null> {
  const result = await db.query<Conversation>(
    `SELECT ${CONVERSATION_COLUMNS}
       FROM conversation_participants me
       JOIN conversations c ON c.community_id = me.community_id AND c.id = me.conversation_id
      WHERE me.community_id = $1 AND me.conversation_id = $2 AND me.user_id = $3`,
    [communityId, conversationId, userId],
  );
  return result.rows[0] ?? null;
}

/** Mensajes de una conversación, del más antiguo al más nuevo. */
export async function listPrivateMessages(
  db: Queryable,
  communityId: string,
  conversationId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<PrivateMessage[]> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const result = await db.query<PrivateMessage>(
    `SELECT ${MESSAGE_COLUMNS}
       FROM private_messages m LEFT JOIN users u ON u.id = m.author_id
      WHERE m.community_id = $1 AND m.conversation_id = $2
      ORDER BY m.created_at, m.id
      LIMIT $3 OFFSET $4`,
    [communityId, conversationId, limit, offset],
  );
  return result.rows;
}

export async function countPrivateMessages(db: Queryable, communityId: string, conversationId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM private_messages WHERE community_id = $1 AND conversation_id = $2`,
    [communityId, conversationId],
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Añade un mensaje si quien escribe participa en la conversación (si no, null). La conversación
 * sube al principio de las listas y quien escribe la tiene leída.
 */
export async function addPrivateMessage(
  pool: Pool,
  communityId: string,
  conversationId: string,
  authorId: string,
  body: string,
): Promise<PrivateMessage | null> {
  return withTransaction(pool, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO private_messages (community_id, conversation_id, author_id, body)
       SELECT $1, $2, $3, $4
        WHERE EXISTS (SELECT 1 FROM conversation_participants
                       WHERE community_id = $1 AND conversation_id = $2 AND user_id = $3)
       RETURNING id`,
      [communityId, conversationId, authorId, body],
    );
    const id = inserted.rows[0]?.id;
    if (!id) return null;
    await client.query(`UPDATE conversations SET last_message_at = now() WHERE community_id = $1 AND id = $2`, [
      communityId,
      conversationId,
    ]);
    await client.query(
      `UPDATE conversation_participants SET last_read_at = now()
        WHERE community_id = $1 AND conversation_id = $2 AND user_id = $3`,
      [communityId, conversationId, authorId],
    );
    const message = await client.query<PrivateMessage>(
      `SELECT ${MESSAGE_COLUMNS} FROM private_messages m LEFT JOIN users u ON u.id = m.author_id
        WHERE m.community_id = $1 AND m.id = $2`,
      [communityId, id],
    );
    return message.rows[0]!;
  });
}

/** Añade participantes (sin repetir a quien ya está), sin pasar del tope. */
export async function addParticipants(
  pool: Pool,
  communityId: string,
  conversationId: string,
  userIds: string[],
): Promise<AddParticipantsResult> {
  try {
    return await withTransaction(pool, async (client) => {
      // Bloquea la conversación para que dos altas a la vez no se salten el tope.
      await client.query(`SELECT 1 FROM conversations WHERE community_id = $1 AND id = $2 FOR UPDATE`, [
        communityId,
        conversationId,
      ]);
      const current = await client.query<{ userId: string }>(
        `SELECT user_id AS "userId" FROM conversation_participants WHERE community_id = $1 AND conversation_id = $2`,
        [communityId, conversationId],
      );
      const present = new Set(current.rows.map((row) => row.userId));
      const added = [...new Set(userIds)].filter((id) => !present.has(id));
      if (present.size + added.length > MAX_PARTICIPANTS) return { ok: false as const, reason: 'too_many' as const };
      if (added.length > 0) {
        await client.query(
          `INSERT INTO conversation_participants (community_id, conversation_id, user_id)
           SELECT $1, $2, x.user_id FROM unnest($3::uuid[]) AS x(user_id)`,
          [communityId, conversationId, added],
        );
      }
      return { ok: true as const, added };
    });
  } catch (error) {
    if (isForeignKey(error)) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

export async function listParticipantIds(db: Queryable, communityId: string, conversationId: string): Promise<string[]> {
  const result = await db.query<{ userId: string }>(
    `SELECT user_id AS "userId" FROM conversation_participants WHERE community_id = $1 AND conversation_id = $2`,
    [communityId, conversationId],
  );
  return result.rows.map((row) => row.userId);
}

/** Marca leída la conversación, y su aviso en la campana. */
export async function markConversationRead(
  db: Queryable,
  communityId: string,
  conversationId: string,
  userId: string,
): Promise<void> {
  await db.query(
    `UPDATE conversation_participants SET last_read_at = now()
      WHERE community_id = $1 AND conversation_id = $2 AND user_id = $3`,
    [communityId, conversationId, userId],
  );
  await db.query(
    `UPDATE notifications SET read_at = now()
      WHERE community_id = $1 AND user_id = $2 AND conversation_id = $3 AND read_at IS NULL`,
    [communityId, userId, conversationId],
  );
}

/** Cuántas conversaciones tienen mensajes sin leer para esa persona. */
export async function countUnreadConversations(db: Queryable, communityId: string, userId: string): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM conversation_participants me
       JOIN conversations c ON c.community_id = me.community_id AND c.id = me.conversation_id
      WHERE me.community_id = $1 AND me.user_id = $2
        AND (me.last_read_at IS NULL OR me.last_read_at < c.last_message_at)`,
    [communityId, userId],
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Avisa de un mensaje privado nuevo. Cada persona tiene como mucho un aviso sin leer por
 * conversación: si ya lo tenía, pasa a apuntar al último mensaje.
 */
export async function notifyPrivateMessage(
  db: Queryable,
  communityId: string,
  conversationId: string,
  messageId: string,
  actorId: string,
  userIds: string[],
): Promise<void> {
  const recipients = uniqueOthers(userIds, actorId);
  if (recipients.length === 0) return;
  await db.query(
    `INSERT INTO notifications (community_id, user_id, kind, conversation_id, message_id, actor_id)
     SELECT $1, x.user_id, 'private_message', $2, $3, $4 FROM unnest($5::uuid[]) AS x(user_id)
     ON CONFLICT (community_id, user_id, conversation_id) WHERE read_at IS NULL AND conversation_id IS NOT NULL
     DO UPDATE SET message_id = EXCLUDED.message_id, actor_id = EXCLUDED.actor_id, created_at = now()`,
    [communityId, conversationId, messageId, actorId, recipients],
  );
}

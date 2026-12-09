import type { Pool } from 'pg';
import { insertPoll, type NewPoll } from './polls';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

const FOREIGN_KEY_VIOLATION = '23503';

function isForeignKeyViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === FOREIGN_KEY_VIOLATION;
}

/** Señal interna para deshacer la transacción y devolver un motivo en vez de lanzar. */
class Abort extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export interface Topic {
  id: string;
  communityId: string;
  forumId: string;
  authorId: string | null;
  authorName: string | null;
  title: string;
  isPinned: boolean;
  isLocked: boolean;
  /** Prefijo del tema ([Abierta], [Trama]…), si tiene. */
  prefixId: string | null;
  prefixName: string | null;
  prefixColor: string | null;
  access: 'public' | 'private';
  visibility: 'visible' | 'secret';
  replyCount: number;
  lastPostAt: Date;
  createdAt: Date;
  /** Personaje con el que se abrió el tema (el del primer mensaje), si lo hay. */
  characterId: string | null;
  characterName: string | null;
  /** Último mensaje no borrado: quién lo escribió y con qué personaje (null si no queda ninguno). */
  lastPost: TopicLastPost | null;
}

export interface TopicLastPost {
  id: string;
  authorId: string | null;
  authorName: string | null;
  characterId: string | null;
  characterName: string | null;
}

export interface Post {
  id: string;
  communityId: string;
  topicId: string;
  authorId: string | null;
  authorName: string | null;
  /** Avatar del autor ('' si no tiene o si ya no existe). */
  authorAvatarUrl: string;
  /** Vacío si el mensaje está borrado. */
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  /** Si no es null, el mensaje está borrado y se muestra como hueco. */
  deletedAt: Date | null;
  /** Si no es null, está oculto por moderación: solo lo ven su autor y quien modera ese foro. */
  hiddenAt: Date | null;
  /** Si es el mensaje que abre el tema (borrarlo borra el tema). */
  isFirst: boolean;
  /** Si conserva algún <script src>: la web lo muestra en una caja aislada. */
  hasScripts: boolean;
  /** Personaje con el que se escribió (null: como la propia cuenta). */
  characterId: string | null;
  characterName: string | null;
  characterAvatarUrl: string;
  /** Firma que se muestra bajo el mensaje: la del personaje, o la de la cuenta. */
  signature: string;
}

export interface PageOptions {
  limit?: number;
  offset?: number;
}

const MAX_PAGE = 100;

function page(options: PageOptions | undefined, defaultLimit: number): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Math.trunc(options?.limit ?? defaultLimit), 1), MAX_PAGE);
  const offset = Math.max(Math.trunc(options?.offset ?? 0), 0);
  return { limit, offset };
}

export const TOPIC_COLUMNS = `t.id, t.community_id AS "communityId", t.forum_id AS "forumId", t.author_id AS "authorId",
  u.display_name AS "authorName", t.title, t.is_pinned AS "isPinned", t.is_locked AS "isLocked",
  t.access, t.visibility, t.reply_count AS "replyCount", t.last_post_at AS "lastPostAt", t.created_at AS "createdAt",
  t.prefix_id AS "prefixId",
  (SELECT px.name FROM topic_prefixes px WHERE px.community_id = t.community_id AND px.id = t.prefix_id) AS "prefixName",
  (SELECT px.color FROM topic_prefixes px WHERE px.community_id = t.community_id AND px.id = t.prefix_id) AS "prefixColor",
  (SELECT f.character_id FROM posts f WHERE f.community_id = t.community_id AND f.topic_id = t.id ORDER BY f.seq LIMIT 1) AS "characterId",
  (SELECT ch.name FROM characters ch
    WHERE ch.community_id = t.community_id
      AND ch.id = (SELECT f.character_id FROM posts f WHERE f.community_id = t.community_id AND f.topic_id = t.id ORDER BY f.seq LIMIT 1)) AS "characterName",
  (SELECT json_build_object('id', lp.id, 'authorId', lp.author_id, 'authorName', lu.display_name,
                            'characterId', lp.character_id, 'characterName', lc.name)
     FROM posts lp
     LEFT JOIN users lu ON lu.id = lp.author_id
     LEFT JOIN characters lc ON lc.community_id = lp.community_id AND lc.id = lp.character_id
    WHERE lp.community_id = t.community_id AND lp.topic_id = t.id AND lp.deleted_at IS NULL
    ORDER BY lp.seq DESC LIMIT 1) AS "lastPost"`;

const POST_COLUMNS = `p.id, p.community_id AS "communityId", p.topic_id AS "topicId", p.author_id AS "authorId",
  u.display_name AS "authorName", COALESCE(u.avatar_url, '') AS "authorAvatarUrl", p.body, p.created_at AS "createdAt", p.edited_at AS "editedAt",
  p.deleted_at AS "deletedAt", p.hidden_at AS "hiddenAt", p.has_scripts AS "hasScripts",
  p.character_id AS "characterId",
  (SELECT ch.name FROM characters ch WHERE ch.community_id = p.community_id AND ch.id = p.character_id) AS "characterName",
  COALESCE((SELECT ch.avatar_url FROM characters ch WHERE ch.community_id = p.community_id AND ch.id = p.character_id), '') AS "characterAvatarUrl",
  COALESCE((SELECT ch.signature FROM characters ch WHERE ch.community_id = p.community_id AND ch.id = p.character_id), u.signature, '') AS "signature",
  p.seq = (SELECT min(f.seq) FROM posts f WHERE f.community_id = p.community_id AND f.topic_id = p.topic_id) AS "isFirst"`;

export type CreateTopicResult =
  | { ok: true; topic: Topic; post: Post }
  | { ok: false; reason: 'forum_not_found' | 'forum_locked' | 'not_a_member' };

/**
 * Crea un tema y su primer mensaje en una transacción. El autor debe ser miembro de la
 * comunidad (si no, not_a_member). En un foro bloqueado no se crean temas.
 */
export async function createTopic(
  pool: Pool,
  communityId: string,
  input: { forumId: string; authorId: string; title: string; body: string; hasScripts?: boolean; prefixId?: string | null; poll?: NewPoll; characterId?: string | null },
): Promise<CreateTopicResult> {
  try {
    return await withTransaction(pool, async (client): Promise<CreateTopicResult> => {
      const forum = await client.query<{ isLocked: boolean }>(
        `SELECT is_locked AS "isLocked" FROM forums WHERE community_id = $1 AND id = $2 FOR SHARE`,
        [communityId, input.forumId],
      );
      if (!forum.rows[0]) throw new Abort('forum_not_found');
      if (forum.rows[0].isLocked) throw new Abort('forum_locked');

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO topics (community_id, forum_id, author_id, title, prefix_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [communityId, input.forumId, input.authorId, input.title, input.prefixId ?? null],
      );
      const topicId = inserted.rows[0]!.id;
      if (input.poll) await insertPoll(client, communityId, topicId, input.poll);
      const postRow = await client.query<{ id: string }>(
        `INSERT INTO posts (community_id, topic_id, author_id, body, has_scripts, character_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [communityId, topicId, input.authorId, input.body, input.hasScripts ?? false, input.characterId ?? null],
      );
      const topic = await client.query<Topic>(
        `SELECT ${TOPIC_COLUMNS} FROM topics t LEFT JOIN users u ON u.id = t.author_id
          WHERE t.community_id = $1 AND t.id = $2`,
        [communityId, topicId],
      );
      const post = await client.query<Post>(
        `SELECT ${POST_COLUMNS} FROM posts p LEFT JOIN users u ON u.id = p.author_id
          WHERE p.community_id = $1 AND p.id = $2`,
        [communityId, postRow.rows[0]!.id],
      );
      return { ok: true, topic: topic.rows[0]!, post: post.rows[0]! };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as 'forum_not_found' | 'forum_locked' };
    // Con el foro ya comprobado, una clave foránea que falla solo puede ser el autor.
    if (isForeignKeyViolation(error)) return { ok: false, reason: 'not_a_member' };
    throw error;
  }
}

export type CreatePostResult =
  | { ok: true; post: Post }
  | { ok: false; reason: 'topic_not_found' | 'topic_locked' | 'forum_locked' | 'not_a_member' };

/**
 * Responde a un tema. Bloquea la fila del tema para que reply_count y last_post_at no se
 * pierdan si dos personas responden a la vez. No admite respuestas en temas o foros bloqueados.
 */
export async function createPost(
  pool: Pool,
  communityId: string,
  input: { topicId: string; authorId: string; body: string; hasScripts?: boolean; characterId?: string | null },
): Promise<CreatePostResult> {
  try {
    return await withTransaction(pool, async (client): Promise<CreatePostResult> => {
      const topic = await client.query<{ topicLocked: boolean; forumLocked: boolean }>(
        `SELECT t.is_locked AS "topicLocked", f.is_locked AS "forumLocked"
           FROM topics t
           JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
          WHERE t.community_id = $1 AND t.id = $2
          FOR UPDATE OF t`,
        [communityId, input.topicId],
      );
      const row = topic.rows[0];
      if (!row) throw new Abort('topic_not_found');
      if (row.topicLocked) throw new Abort('topic_locked');
      if (row.forumLocked) throw new Abort('forum_locked');

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO posts (community_id, topic_id, author_id, body, has_scripts, character_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [communityId, input.topicId, input.authorId, input.body, input.hasScripts ?? false, input.characterId ?? null],
      );
      await client.query(
        `UPDATE topics SET reply_count = reply_count + 1, last_post_at = now(), updated_at = now()
          WHERE community_id = $1 AND id = $2`,
        [communityId, input.topicId],
      );
      const post = await client.query<Post>(
        `SELECT ${POST_COLUMNS} FROM posts p LEFT JOIN users u ON u.id = p.author_id
          WHERE p.community_id = $1 AND p.id = $2`,
        [communityId, inserted.rows[0]!.id],
      );
      return { ok: true, post: post.rows[0]! };
    });
  } catch (error) {
    if (error instanceof Abort) {
      return { ok: false, reason: error.reason as 'topic_not_found' | 'topic_locked' | 'forum_locked' };
    }
    if (isForeignKeyViolation(error)) return { ok: false, reason: 'not_a_member' };
    throw error;
  }
}

export async function findTopic(db: Queryable, communityId: string, topicId: string): Promise<Topic | null> {
  const result = await db.query<Topic>(
    `SELECT ${TOPIC_COLUMNS} FROM topics t LEFT JOIN users u ON u.id = t.author_id
      WHERE t.community_id = $1 AND t.id = $2`,
    [communityId, topicId],
  );
  return result.rows[0] ?? null;
}

/**
 * Temas de un foro: primero los fijados y luego los de actividad más reciente.
 * excludeTopicIds: temas que no deben aparecer (secretos a los que la persona no tiene acceso).
 */
export async function listTopics(
  db: Queryable,
  communityId: string,
  forumId: string,
  options?: PageOptions & { excludeTopicIds?: string[]; prefixId?: string },
): Promise<Topic[]> {
  const { limit, offset } = page(options, 30);
  const result = await db.query<Topic>(
    `SELECT ${TOPIC_COLUMNS} FROM topics t LEFT JOIN users u ON u.id = t.author_id
      WHERE t.community_id = $1 AND t.forum_id = $2 AND t.id <> ALL($5::uuid[])
        AND ($6::uuid IS NULL OR t.prefix_id = $6::uuid)
      ORDER BY t.is_pinned DESC, t.last_post_at DESC, t.id
      LIMIT $3 OFFSET $4`,
    [communityId, forumId, limit, offset, options?.excludeTopicIds ?? [], options?.prefixId ?? null],
  );
  return result.rows;
}

export type RecentTopic = Topic & { forumName: string };

/**
 * Temas con actividad más reciente de toda la comunidad (para las plantillas: «últimos temas»).
 * excludeTopicIds: los que quien mira no puede abrir (listBlockedTopicIds).
 */
export async function listRecentTopics(
  db: Queryable,
  communityId: string,
  options?: { limit?: number; excludeTopicIds?: string[] },
): Promise<RecentTopic[]> {
  const limit = Math.min(Math.max(Math.trunc(options?.limit ?? 10), 1), 50);
  const result = await db.query<RecentTopic>(
    `SELECT ${TOPIC_COLUMNS}, f.name AS "forumName"
       FROM topics t
       JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
       LEFT JOIN users u ON u.id = t.author_id
      WHERE t.community_id = $1 AND t.id <> ALL($3::uuid[])
      ORDER BY t.last_post_at DESC, t.id
      LIMIT $2`,
    [communityId, limit, options?.excludeTopicIds ?? []],
  );
  return result.rows;
}

/** Mensajes de un tema en orden de publicación. */
export async function listPosts(
  db: Queryable,
  communityId: string,
  topicId: string,
  options?: PageOptions,
): Promise<Post[]> {
  const { limit, offset } = page(options, 20);
  const result = await db.query<Post>(
    `SELECT ${POST_COLUMNS} FROM posts p LEFT JOIN users u ON u.id = p.author_id
      WHERE p.community_id = $1 AND p.topic_id = $2
      ORDER BY p.seq
      LIMIT $3 OFFSET $4`,
    [communityId, topicId, limit, offset],
  );
  return result.rows;
}

// ---------- Título, fijar y cerrar ----------

/**
 * Cambia el título, el fijado y/o el cierre de un tema. Solo cambia lo que se indique. No toca
 * last_post_at, así que el orden por actividad se mantiene. null si el tema no existe en esa comunidad.
 */
export async function updateTopic(
  db: Queryable,
  communityId: string,
  topicId: string,
  changes: { title?: string; isPinned?: boolean; isLocked?: boolean; prefixId?: string | null },
): Promise<Topic | null> {
  const result = await db.query(
    `UPDATE topics
        SET title = COALESCE($3, title),
            is_pinned = COALESCE($4, is_pinned),
            is_locked = COALESCE($5, is_locked),
            prefix_id = CASE WHEN $6 THEN $7::uuid ELSE prefix_id END,
            updated_at = now()
      WHERE community_id = $1 AND id = $2`,
    [
      communityId,
      topicId,
      changes.title ?? null,
      changes.isPinned ?? null,
      changes.isLocked ?? null,
      changes.prefixId !== undefined,
      changes.prefixId ?? null,
    ],
  );
  return result.rowCount ? findTopic(db, communityId, topicId) : null;
}

// ---------- Moderación: mover, dividir y unir ----------

/** Recalcula el número de respuestas y la última actividad de un tema. */
async function recountTopic(db: Queryable, communityId: string, topicId: string): Promise<void> {
  await db.query(
    `UPDATE topics t
        SET reply_count = GREATEST((SELECT count(*) FROM posts p WHERE p.community_id = t.community_id AND p.topic_id = t.id) - 1, 0),
            last_post_at = COALESCE((SELECT max(p.created_at) FROM posts p WHERE p.community_id = t.community_id AND p.topic_id = t.id), t.last_post_at),
            updated_at = now()
      WHERE t.community_id = $1 AND t.id = $2`,
    [communityId, topicId],
  );
}

/** Lleva un tema a otro foro de la misma comunidad. null si el tema o el foro no existen. */
export async function moveTopic(db: Queryable, communityId: string, topicId: string, forumId: string): Promise<Topic | null> {
  const result = await db.query(
    `UPDATE topics SET forum_id = $3, updated_at = now()
      WHERE community_id = $1 AND id = $2
        AND EXISTS (SELECT 1 FROM forums f WHERE f.community_id = $1 AND f.id = $3)`,
    [communityId, topicId, forumId],
  );
  return result.rowCount ? findTopic(db, communityId, topicId) : null;
}

export type SplitTopicResult =
  | { ok: true; topic: Topic }
  | { ok: false; reason: 'topic_not_found' | 'forum_not_found' | 'invalid_posts' };

/**
 * Divide un tema: los mensajes indicados (de ese tema, sin el primero) pasan a un tema nuevo con
 * ese título, en el foro indicado. El autor del tema nuevo es el del primer mensaje que se lleva.
 */
export async function splitTopic(
  pool: Pool,
  communityId: string,
  input: { topicId: string; postIds: string[]; title: string; forumId: string },
): Promise<SplitTopicResult> {
  try {
    return await withTransaction(pool, async (client): Promise<SplitTopicResult> => {
      const topic = await client.query(`SELECT 1 FROM topics WHERE community_id = $1 AND id = $2 FOR UPDATE`, [
        communityId,
        input.topicId,
      ]);
      if (!topic.rowCount) throw new Abort('topic_not_found');
      const forum = await client.query(`SELECT 1 FROM forums WHERE community_id = $1 AND id = $2`, [communityId, input.forumId]);
      if (!forum.rowCount) throw new Abort('forum_not_found');
      const ids = [...new Set(input.postIds)];
      const moving = await client.query<{ id: string; authorId: string | null; createdAt: Date; isFirst: boolean }>(
        `SELECT p.id, p.author_id AS "authorId", p.created_at AS "createdAt",
                p.seq = (SELECT min(x.seq) FROM posts x WHERE x.community_id = p.community_id AND x.topic_id = p.topic_id) AS "isFirst"
           FROM posts p
          WHERE p.community_id = $1 AND p.topic_id = $2 AND p.id = ANY($3::uuid[])
          ORDER BY p.seq`,
        [communityId, input.topicId, ids],
      );
      if (ids.length === 0 || moving.rows.length !== ids.length || moving.rows.some((row) => row.isFirst)) {
        throw new Abort('invalid_posts');
      }
      const first = moving.rows[0]!;
      const created = await client.query<{ id: string }>(
        `INSERT INTO topics (community_id, forum_id, author_id, title, created_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [communityId, input.forumId, first.authorId, input.title, first.createdAt],
      );
      const newId = created.rows[0]!.id;
      await client.query(`UPDATE posts SET topic_id = $3 WHERE community_id = $1 AND id = ANY($2::uuid[])`, [
        communityId,
        ids,
        newId,
      ]);
      await client.query(`UPDATE notifications SET topic_id = $3 WHERE community_id = $1 AND post_id = ANY($2::uuid[])`, [
        communityId,
        ids,
        newId,
      ]);
      await recountTopic(client, communityId, input.topicId);
      await recountTopic(client, communityId, newId);
      return { ok: true, topic: (await findTopic(client, communityId, newId))! };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as 'topic_not_found' | 'forum_not_found' | 'invalid_posts' };
    throw error;
  }
}

/**
 * Une dos temas: todos los mensajes del tema origen pasan al destino (quedan intercalados por
 * fecha) y el origen desaparece. Sus seguidores pasan a seguir el destino.
 */
export async function mergeTopics(
  pool: Pool,
  communityId: string,
  sourceId: string,
  targetId: string,
): Promise<Topic | null> {
  if (sourceId === targetId) return null;
  return withTransaction(pool, async (client) => {
    const both = await client.query(
      `SELECT id FROM topics WHERE community_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
      [communityId, [sourceId, targetId]],
    );
    if (both.rowCount !== 2) return null;
    await client.query(`UPDATE posts SET topic_id = $3 WHERE community_id = $1 AND topic_id = $2`, [
      communityId,
      sourceId,
      targetId,
    ]);
    await client.query(`UPDATE notifications SET topic_id = $3 WHERE community_id = $1 AND topic_id = $2`, [
      communityId,
      sourceId,
      targetId,
    ]);
    await client.query(
      `INSERT INTO topic_subscriptions (community_id, user_id, topic_id)
       SELECT community_id, user_id, $3 FROM topic_subscriptions WHERE community_id = $1 AND topic_id = $2
       ON CONFLICT DO NOTHING`,
      [communityId, sourceId, targetId],
    );
    await client.query(`DELETE FROM topics WHERE community_id = $1 AND id = $2`, [communityId, sourceId]);
    await recountTopic(client, communityId, targetId);
    return findTopic(client, communityId, targetId);
  });
}

// ---------- Editar y borrar ----------

/** Un mensaje con lo necesario para decidir si se puede editar o borrar. */
export interface PostContext {
  id: string;
  topicId: string;
  authorId: string | null;
  isFirst: boolean;
  isDeleted: boolean;
  /** Oculto por moderación (opcional: solo lo rellena findPostContext). */
  isHidden?: boolean;
  topicLocked: boolean;
  forumLocked: boolean;
}

export async function findPostContext(db: Queryable, communityId: string, postId: string): Promise<PostContext | null> {
  const result = await db.query<PostContext>(
    `SELECT p.id, p.topic_id AS "topicId", p.author_id AS "authorId",
            p.seq = (SELECT min(x.seq) FROM posts x WHERE x.community_id = p.community_id AND x.topic_id = p.topic_id) AS "isFirst",
            p.deleted_at IS NOT NULL AS "isDeleted", p.hidden_at IS NOT NULL AS "isHidden",
            t.is_locked AS "topicLocked", f.is_locked AS "forumLocked"
       FROM posts p
       JOIN topics t ON t.community_id = p.community_id AND t.id = p.topic_id
       JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
      WHERE p.community_id = $1 AND p.id = $2`,
    [communityId, postId],
  );
  return result.rows[0] ?? null;
}

async function findPost(db: Queryable, communityId: string, postId: string): Promise<Post | null> {
  const result = await db.query<Post>(
    `SELECT ${POST_COLUMNS} FROM posts p LEFT JOIN users u ON u.id = p.author_id
      WHERE p.community_id = $1 AND p.id = $2`,
    [communityId, postId],
  );
  return result.rows[0] ?? null;
}

/**
 * Cambia el texto de un mensaje y marca edited_at. Antes guarda la versión anterior en el historial
 * (post_revisions), si el texto cambia. null si no existe o está borrado.
 */
export async function updatePostBody(
  pool: Pool,
  communityId: string,
  postId: string,
  body: string,
  hasScripts = false,
  editedBy: string | null = null,
  /** undefined: deja el personaje como está; null: como la propia cuenta. */
  characterId?: string | null,
): Promise<Post | null> {
  const changed = await withTransaction(pool, async (client) => {
    const current = await client.query<{ body: string; hasScripts: boolean }>(
      `SELECT body, has_scripts AS "hasScripts" FROM posts
        WHERE community_id = $1 AND id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [communityId, postId],
    );
    const previous = current.rows[0];
    if (!previous) return false;
    if (previous.body !== body || previous.hasScripts !== hasScripts) {
      await client.query(
        `INSERT INTO post_revisions (community_id, post_id, body, has_scripts, edited_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [communityId, postId, previous.body, previous.hasScripts, editedBy],
      );
    }
    await client.query(
      `UPDATE posts SET body = $3, has_scripts = $4, edited_at = now(),
              character_id = CASE WHEN $5 THEN $6::uuid ELSE character_id END
        WHERE community_id = $1 AND id = $2`,
      [communityId, postId, body, hasScripts, characterId !== undefined, characterId ?? null],
    );
    return true;
  });
  return changed ? findPost(pool, communityId, postId) : null;
}

export interface PostRevision {
  id: string;
  body: string;
  hasScripts: boolean;
  /** Quién hizo la edición que dejó atrás esta versión. */
  editedByName: string | null;
  /** Cuándo se sustituyó esta versión. */
  createdAt: Date;
}

/** Versiones anteriores de un mensaje, de la más reciente a la más antigua. */
export async function listPostRevisions(db: Queryable, communityId: string, postId: string): Promise<PostRevision[]> {
  const result = await db.query<PostRevision>(
    `SELECT r.id, r.body, r.has_scripts AS "hasScripts", u.display_name AS "editedByName", r.created_at AS "createdAt"
       FROM post_revisions r
       LEFT JOIN users u ON u.id = r.edited_by
      WHERE r.community_id = $1 AND r.post_id = $2
      ORDER BY r.created_at DESC, r.id`,
    [communityId, postId],
  );
  return result.rows;
}

/**
 * Deja el mensaje como hueco: vacía el texto, marca deleted_at y borra su historial (lo borrado no
 * debe poder leerse en versiones anteriores). null si no existe o ya estaba borrado.
 */
export async function softDeletePost(db: Queryable, communityId: string, postId: string): Promise<Post | null> {
  await db.query(`DELETE FROM post_revisions WHERE community_id = $1 AND post_id = $2`, [communityId, postId]);
  const result = await db.query(
    `UPDATE posts SET body = '', has_scripts = false, deleted_at = now()
      WHERE community_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [communityId, postId],
  );
  return result.rowCount ? findPost(db, communityId, postId) : null;
}

/** Borra un tema con todos sus mensajes y sus reglas de permiso. false si no existía. */
export async function deleteTopic(db: Queryable, communityId: string, topicId: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM topics WHERE community_id = $1 AND id = $2`, [communityId, topicId]);
  return (result.rowCount ?? 0) > 0;
}

// ---------- Contenido de una persona (perfil) ----------

export interface UserTopic extends Topic {
  forumName: string;
}

export interface UserPost {
  id: string;
  topicId: string;
  topicTitle: string;
  forumId: string;
  createdAt: Date;
  /** Primeros caracteres del mensaje como texto (sin etiquetas), para listados. */
  excerpt: string;
}

/**
 * Temas escritos por una persona, los más recientes primero. excludeTopicIds son los que quien
 * mira no puede leer (ver listBlockedTopicIds): no aparecen ni cuentan.
 */
export async function listTopicsByAuthor(
  db: Queryable,
  communityId: string,
  authorId: string,
  options?: PageOptions & { excludeTopicIds?: string[] },
): Promise<UserTopic[]> {
  const { limit, offset } = page(options, 30);
  const result = await db.query<UserTopic>(
    `SELECT ${TOPIC_COLUMNS}, f.name AS "forumName"
       FROM topics t
       JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
       LEFT JOIN users u ON u.id = t.author_id
      WHERE t.community_id = $1 AND t.author_id = $2 AND t.id <> ALL($5::uuid[])
      ORDER BY t.created_at DESC, t.id
      LIMIT $3 OFFSET $4`,
    [communityId, authorId, limit, offset, options?.excludeTopicIds ?? []],
  );
  return result.rows;
}

/** Mensajes escritos por una persona, los más recientes primero. */
export async function listPostsByAuthor(
  db: Queryable,
  communityId: string,
  authorId: string,
  options?: PageOptions & { excludeTopicIds?: string[] },
): Promise<UserPost[]> {
  const { limit, offset } = page(options, 20);
  const result = await db.query<UserPost>(
    `SELECT p.id, p.topic_id AS "topicId", t.title AS "topicTitle", t.forum_id AS "forumId",
            p.created_at AS "createdAt",
            left(btrim(regexp_replace(
              replace(replace(replace(replace(replace(replace(regexp_replace(p.body, '<[^>]*>', ' ', 'g'),
                '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'),
              '\\s+', ' ', 'g')), 300) AS excerpt
       FROM posts p
       JOIN topics t ON t.community_id = p.community_id AND t.id = p.topic_id
      WHERE p.community_id = $1 AND p.author_id = $2 AND p.deleted_at IS NULL AND p.hidden_at IS NULL AND p.topic_id <> ALL($5::uuid[])
      ORDER BY p.seq DESC
      LIMIT $3 OFFSET $4`,
    [communityId, authorId, limit, offset, options?.excludeTopicIds ?? []],
  );
  return result.rows;
}

/** Número de temas y de mensajes de una persona en la comunidad, sin contar los excluidos. */
export async function countContentByAuthor(
  db: Queryable,
  communityId: string,
  authorId: string,
  excludeTopicIds: string[] = [],
): Promise<{ topics: number; posts: number }> {
  const result = await db.query<{ topics: number; posts: number }>(
    `SELECT
       (SELECT count(*)::int FROM topics t
         WHERE t.community_id = $1 AND t.author_id = $2 AND t.id <> ALL($3::uuid[])) AS topics,
       (SELECT count(*)::int FROM posts p
         WHERE p.community_id = $1 AND p.author_id = $2 AND p.deleted_at IS NULL
           AND p.topic_id <> ALL($3::uuid[])) AS posts`,
    [communityId, authorId, excludeTopicIds],
  );
  return result.rows[0]!;
}

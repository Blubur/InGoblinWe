import type { Pool } from 'pg';
import {
  AccessResolver,
  type AccessMode,
  type CategoryNode,
  type ForumNode,
  type Rule,
  type TopicNode,
  type VisibilityMode,
} from './access';

type Queryable = Pick<Pool, 'query'>;

/**
 * Carga lo necesario para resolver el acceso de una persona en una comunidad: las categorías
 * y foros (con su acceso), y las reglas que son suyas o de sus grupos. Son tres consultas
 * pequeñas; el resolutor trabaja luego en memoria.
 */
export async function loadResolver(
  db: Queryable,
  communityId: string,
  userId: string,
  isAdmin: boolean,
): Promise<AccessResolver> {
  const [categories, forums, rules] = await Promise.all([
    db.query<CategoryNode>(`SELECT id, access, visibility FROM categories WHERE community_id = $1`, [communityId]),
    db.query<ForumNode>(
      `SELECT id, category_id AS "categoryId", parent_forum_id AS "parentForumId", access, visibility
         FROM forums WHERE community_id = $1`,
      [communityId],
    ),
    db.query<Rule>(
      `SELECT group_id AS "groupId", user_id AS "userId", category_id AS "categoryId",
              forum_id AS "forumId", topic_id AS "topicId", permission, allowed
         FROM permission_rules
        WHERE community_id = $1
          AND (user_id = $2
               -- Sus grupos: añadidos sin caducar y automáticos que cumple (migración 0025).
               OR (group_id IS NOT NULL AND goblins_in_group($1, group_id, $2)))`,
      [communityId, userId],
    ),
  ]);
  return new AccessResolver(userId, isAdmin, categories.rows, forums.rows, rules.rows);
}

/**
 * Temas privados de la comunidad que NO deben aparecer en listados ni contadores para esta
 * persona (secretos a los que no tiene acceso, o dentro de algo que no puede ver).
 */
export async function listUnlistedTopicIds(
  db: Queryable,
  communityId: string,
  resolver: AccessResolver,
): Promise<string[]> {
  const result = await db.query<TopicNode>(
    `SELECT id, forum_id AS "forumId", author_id AS "authorId", access, visibility
       FROM topics WHERE community_id = $1 AND access = 'private'`,
    [communityId],
  );
  return result.rows.filter((topic) => !resolver.topicAccess(topic)?.listed).map((topic) => topic.id);
}

/** Cambia el acceso y la visibilidad de una categoría, un foro o un tema. false si no existe. */
export async function setAccess(
  db: Queryable,
  communityId: string,
  target: { kind: 'category' | 'forum' | 'topic'; id: string },
  values: { access: AccessMode; visibility: VisibilityMode },
): Promise<boolean> {
  const table = target.kind === 'category' ? 'categories' : target.kind === 'forum' ? 'forums' : 'topics';
  const result = await db.query(
    `UPDATE ${table} SET access = $3, visibility = $4 WHERE community_id = $1 AND id = $2`,
    [communityId, target.id, values.access, values.visibility],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Temas que esta persona NO puede leer: los privados sin acceso y todos los que están dentro de
 * un foro, subforo o categoría a los que no puede entrar. Sirve para filtrar listas que cruzan
 * foros (temas y mensajes de una persona) y sus contadores. A diferencia de
 * listUnlistedTopicIds, que solo oculta lo secreto en los listados de un foro, aquí se excluye
 * todo lo que no se puede abrir.
 */
export async function listBlockedTopicIds(
  db: Queryable,
  communityId: string,
  resolver: AccessResolver,
): Promise<string[]> {
  const forums = await db.query<{ id: string }>(`SELECT id FROM forums WHERE community_id = $1`, [communityId]);
  const openForumIds = forums.rows.filter((forum) => resolver.forumAccess(forum.id)?.allowed).map((forum) => forum.id);
  const result = await db.query<TopicNode>(
    `SELECT id, forum_id AS "forumId", author_id AS "authorId", access, visibility
       FROM topics
      WHERE community_id = $1 AND (access = 'private' OR NOT (forum_id = ANY($2::uuid[])))`,
    [communityId, openForumIds],
  );
  return result.rows.filter((topic) => !resolver.topicAccess(topic)?.allowed).map((topic) => topic.id);
}

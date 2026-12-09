import type { Pool } from 'pg';
import { TOPIC_COLUMNS, type Topic } from './topics';

type Queryable = Pick<Pool, 'query'>;

/**
 * Qué se busca:
 * - mensajes: cada mensaje que contiene las palabras.
 * - temas: los temas cuyo título o alguno de sus mensajes las contiene (uno por tema).
 * - titulos: solo los títulos de los temas.
 */
export const SEARCH_KINDS = ['mensajes', 'temas', 'titulos'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** relevancia: lo que mejor coincide primero; recientes: lo más nuevo primero. */
export const SEARCH_ORDERS = ['relevancia', 'recientes'] as const;
export type SearchOrder = (typeof SEARCH_ORDERS)[number];

/**
 * Las coincidencias de los extractos y títulos resaltados van entre estos dos caracteres (que se
 * quitan antes del texto de los mensajes, así que no pueden venir de quien escribe). Quien lo
 * muestre debe escapar el texto y cambiar las marcas por <mark>.
 */
export const SEARCH_MARK_START = '\u0002';
export const SEARCH_MARK_END = '\u0003';

export interface SearchOptions {
  /** Texto tal como lo escribe la persona: palabras, "frase exacta", -excluir, una OR otra. */
  query: string;
  kind: SearchKind;
  order: SearchOrder;
  /** Temas que quien busca no puede leer (ver listBlockedTopicIds): nunca aparecen. */
  excludeTopicIds: string[];
  /** Solo en estos foros (null: en todos). */
  forumIds: string[] | null;
  /** Solo de quien tenga este nombre (cuenta o personaje; sin distinguir mayúsculas). */
  authorName: string | null;
  limit: number;
  offset: number;
}

export interface SearchPostHit {
  id: string;
  topicId: string;
  topicTitle: string;
  forumId: string;
  forumName: string;
  authorId: string | null;
  authorName: string | null;
  characterId: string | null;
  characterName: string | null;
  createdAt: Date;
  /** Trozo del mensaje como texto, con las coincidencias marcadas (SEARCH_MARK_START/END). */
  excerpt: string;
}

export interface SearchTopicHit extends Topic {
  forumName: string;
  /** El título con las coincidencias marcadas. */
  titleHighlight: string;
  /** Mensaje que mejor coincide (null si solo coincide el título). */
  matchPostId: string | null;
  /** Trozo de ese mensaje con las coincidencias marcadas ('' si solo coincide el título). */
  excerpt: string;
}

export type SearchResult =
  | { kind: 'mensajes'; total: number; posts: SearchPostHit[]; emptyQuery: boolean }
  | { kind: 'temas' | 'titulos'; total: number; topics: SearchTopicHit[]; emptyQuery: boolean };

const HEADLINE = `'StartSel=' || chr(2) || ', StopSel=' || chr(3) || ', MaxWords=40, MinWords=15, MaxFragments=2, FragmentDelimiter=" … "'`;
const TITLE_HEADLINE = `'StartSel=' || chr(2) || ', StopSel=' || chr(3) || ', HighlightAll=true'`;
const POST_VECTOR = 'goblins_search_vector(p.body)';
const TITLE_VECTOR = `to_tsvector('spanish'::regconfig, t.title)`;

/** Cuentas y personajes de la comunidad con ese nombre ($1 comunidad, $n el nombre). */
function authorFilter(nameParam: string, userColumn: string, characterExpr: string): string {
  return `(${nameParam}::text IS NULL
    OR ${userColumn} IN (SELECT m.user_id FROM memberships m JOIN users au ON au.id = m.user_id
                          WHERE m.community_id = $1 AND lower(au.display_name) = lower(${nameParam}::text))
    OR ${characterExpr} IN (SELECT ac.id FROM characters ac WHERE ac.community_id = $1 AND lower(ac.name) = lower(${nameParam}::text)))`;
}

/** true si el texto no deja ninguna palabra que buscar (vacío, o solo palabras como «el», «de»). */
export async function isEmptySearch(db: Queryable, query: string): Promise<boolean> {
  if (!query.trim()) return true;
  const result = await db.query<{ empty: boolean }>(
    `SELECT numnode(websearch_to_tsquery('spanish'::regconfig, $1)) = 0 AS empty`,
    [query],
  );
  return result.rows[0]?.empty ?? true;
}

async function searchPosts(db: Queryable, communityId: string, options: SearchOptions): Promise<{ total: number; posts: SearchPostHit[] }> {
  const order = options.order === 'recientes' ? 'p.seq DESC' : 'rank DESC, p.seq DESC';
  const run = (limit: number, offset: number) =>
    db.query<SearchPostHit & { total: string }>(
      `WITH q AS (SELECT websearch_to_tsquery('spanish'::regconfig, $2) AS query),
       matches AS (
         SELECT p.id, p.seq, ts_rank(${POST_VECTOR}, q.query) AS rank, count(*) OVER () AS total
           FROM q CROSS JOIN posts p
           JOIN topics t ON t.community_id = p.community_id AND t.id = p.topic_id
          WHERE p.community_id = $1 AND p.deleted_at IS NULL AND p.hidden_at IS NULL
            AND ${POST_VECTOR} @@ q.query
            AND p.topic_id <> ALL($3::uuid[])
            AND ($4::uuid[] IS NULL OR t.forum_id = ANY($4::uuid[]))
            AND ${authorFilter('$5', 'p.author_id', 'p.character_id')}
          ORDER BY ${order}
          LIMIT $6 OFFSET $7
       )
       SELECT p.id, p.topic_id AS "topicId", t.title AS "topicTitle", t.forum_id AS "forumId", f.name AS "forumName",
              p.author_id AS "authorId", u.display_name AS "authorName",
              p.character_id AS "characterId", ch.name AS "characterName", p.created_at AS "createdAt",
              ts_headline('spanish'::regconfig, goblins_post_text(p.body), q.query, ${HEADLINE}) AS excerpt,
              m.total
         FROM matches m
         CROSS JOIN q
         JOIN posts p ON p.community_id = $1 AND p.id = m.id
         JOIN topics t ON t.community_id = p.community_id AND t.id = p.topic_id
         JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
         LEFT JOIN users u ON u.id = p.author_id
         LEFT JOIN characters ch ON ch.community_id = p.community_id AND ch.id = p.character_id
        ORDER BY ${order.replace('rank', 'm.rank')}`,
      [communityId, options.query, options.excludeTopicIds, options.forumIds, options.authorName, limit, offset],
    );
  const result = await run(options.limit, options.offset);
  const total = result.rows[0] ? Number(result.rows[0].total) : options.offset > 0 ? await countOf(run) : 0;
  return { total, posts: result.rows.map(({ total: _total, ...hit }) => hit) };
}

async function searchTopics(db: Queryable, communityId: string, options: SearchOptions): Promise<{ total: number; topics: SearchTopicHit[] }> {
  const order = options.order === 'recientes' ? 'last_post_at DESC, id' : 'rank DESC, last_post_at DESC, id';
  const firstCharacter = `(SELECT fp.character_id FROM posts fp WHERE fp.community_id = t.community_id AND fp.topic_id = t.id ORDER BY fp.seq LIMIT 1)`;
  const run = (limit: number, offset: number) =>
    db.query<SearchTopicHit & { total: string }>(
      `WITH q AS (SELECT websearch_to_tsquery('spanish'::regconfig, $2) AS query),
       post_hits AS (
         SELECT DISTINCT ON (p.topic_id) p.topic_id, p.id AS post_id, ts_rank(${POST_VECTOR}, q.query) AS rank
           FROM q CROSS JOIN posts p
          WHERE NOT $8::boolean AND p.community_id = $1 AND p.deleted_at IS NULL AND p.hidden_at IS NULL
            AND ${POST_VECTOR} @@ q.query
            AND p.topic_id <> ALL($3::uuid[])
          ORDER BY p.topic_id, rank DESC, p.seq
       ),
       matches AS (
         SELECT t.id, t.last_post_at, h.post_id,
                greatest(coalesce(h.rank, 0), ts_rank(${TITLE_VECTOR}, q.query) * 2) AS rank,
                count(*) OVER () AS total
           FROM q CROSS JOIN topics t
           LEFT JOIN post_hits h ON h.topic_id = t.id
          WHERE t.community_id = $1 AND t.id <> ALL($3::uuid[])
            AND (${TITLE_VECTOR} @@ q.query OR h.topic_id IS NOT NULL)
            AND ($4::uuid[] IS NULL OR t.forum_id = ANY($4::uuid[]))
            AND ${authorFilter('$5', 't.author_id', firstCharacter)}
          ORDER BY ${order}
          LIMIT $6 OFFSET $7
       )
       SELECT ${TOPIC_COLUMNS}, f.name AS "forumName", m.post_id AS "matchPostId",
              ts_headline('spanish'::regconfig, t.title, q.query, ${TITLE_HEADLINE}) AS "titleHighlight",
              COALESCE((SELECT ts_headline('spanish'::regconfig, goblins_post_text(mp.body), q.query, ${HEADLINE})
                          FROM posts mp WHERE mp.community_id = t.community_id AND mp.id = m.post_id), '') AS excerpt,
              m.total
         FROM matches m
         CROSS JOIN q
         JOIN topics t ON t.community_id = $1 AND t.id = m.id
         JOIN forums f ON f.community_id = t.community_id AND f.id = t.forum_id
         LEFT JOIN users u ON u.id = t.author_id
        ORDER BY ${order.replace('rank', 'm.rank').replace('last_post_at', 'm.last_post_at').replace(', id', ', m.id')}`,
      [communityId, options.query, options.excludeTopicIds, options.forumIds, options.authorName, limit, offset, options.kind === 'titulos'],
    );
  const result = await run(options.limit, options.offset);
  const total = result.rows[0] ? Number(result.rows[0].total) : options.offset > 0 ? await countOf(run) : 0;
  return { total, topics: result.rows.map(({ total: _total, ...hit }) => hit) };
}

/** Total cuando la página pedida queda fuera de los resultados (se pide la primera fila). */
async function countOf(run: (limit: number, offset: number) => Promise<{ rows: { total: string }[] }>): Promise<number> {
  const first = await run(1, 0);
  return first.rows[0] ? Number(first.rows[0].total) : 0;
}

/**
 * Busca en los temas y mensajes de una comunidad. Nunca devuelve mensajes borrados ni ocultos por
 * moderación, ni nada de los temas de excludeTopicIds. Si el texto no deja palabras que buscar,
 * devuelve vacío con emptyQuery.
 */
export async function searchCommunity(db: Queryable, communityId: string, options: SearchOptions): Promise<SearchResult> {
  const emptyQuery = await isEmptySearch(db, options.query);
  if (options.kind === 'mensajes') {
    if (emptyQuery) return { kind: 'mensajes', total: 0, posts: [], emptyQuery };
    return { kind: 'mensajes', ...(await searchPosts(db, communityId, options)), emptyQuery };
  }
  if (emptyQuery) return { kind: options.kind, total: 0, topics: [], emptyQuery };
  return { kind: options.kind, ...(await searchTopics(db, communityId, options)), emptyQuery };
}

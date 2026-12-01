import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/**
 * Directorio de miembros (memberlist): búsqueda, filtros, orden y paginación en una consulta.
 * Las cifras (temas, mensajes, último mensaje) no cuentan los temas que quien mira no puede abrir
 * (excludeTopicIds, como en el perfil): el directorio no revela nada que el foro esconda.
 */

export const DIRECTORY_SORTS = ['nombre', 'alta', 'mensajes', 'temas', 'actividad'] as const;
export type DirectorySort = (typeof DIRECTORY_SORTS)[number];

export interface DirectoryOptions {
  /** Texto dentro del nombre público (sin distinguir mayúsculas). */
  search?: string;
  role?: 'admin' | 'member';
  /** Solo los miembros de este grupo (el servicio solo lo permite a los administradores). */
  groupId?: string;
  sort?: DirectorySort;
  direction?: 'asc' | 'desc';
  limit: number;
  offset: number;
  excludeTopicIds?: string[];
}

export interface DirectoryMember {
  id: string;
  displayName: string;
  avatarUrl: string;
  role: 'admin' | 'member';
  joinedAt: Date;
  topics: number;
  posts: number;
  lastPostAt: Date | null;
}

const ORDER: Record<DirectorySort, string> = {
  nombre: 'lower(display_name)',
  alta: 'joined_at',
  mensajes: 'posts',
  temas: 'topics',
  actividad: 'last_post_at',
};

/** Lo que el usuario escribe en el buscador se busca tal cual (sin comodines de LIKE). */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function listMemberDirectory(
  db: Queryable,
  communityId: string,
  options: DirectoryOptions,
): Promise<{ members: DirectoryMember[]; total: number }> {
  const sort = options.sort ?? 'nombre';
  const direction = options.direction ?? (sort === 'nombre' ? 'asc' : 'desc');
  // Columna y sentido salen de listas cerradas: nunca del texto que llega.
  const order = `${ORDER[sort]} ${direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, lower(display_name) ASC, id ASC`;
  const search = options.search?.trim();
  const result = await db.query<DirectoryMember & { total: number }>(
    `WITH base AS (
       SELECT u.id, u.display_name, u.avatar_url, m.role, m.created_at AS joined_at,
              (SELECT count(*)::int FROM topics t
                WHERE t.community_id = $1 AND t.author_id = u.id AND t.id <> ALL($2::uuid[])) AS topics,
              (SELECT count(*)::int FROM posts p
                WHERE p.community_id = $1 AND p.author_id = u.id AND p.deleted_at IS NULL
                  AND p.topic_id <> ALL($2::uuid[])) AS posts,
              (SELECT max(p.created_at) FROM posts p
                WHERE p.community_id = $1 AND p.author_id = u.id AND p.deleted_at IS NULL
                  AND p.topic_id <> ALL($2::uuid[])) AS last_post_at
         FROM memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.community_id = $1 AND u.status = 'active'
          AND ($3::text IS NULL OR u.display_name ILIKE $3)
          AND ($4::text IS NULL OR m.role::text = $4)
          AND ($5::uuid IS NULL OR EXISTS (
                SELECT 1 FROM group_members g WHERE g.community_id = $1 AND g.group_id = $5 AND g.user_id = u.id))
     )
     SELECT id, display_name AS "displayName", avatar_url AS "avatarUrl", role, joined_at AS "joinedAt",
            topics, posts, last_post_at AS "lastPostAt", count(*) OVER ()::int AS total
       FROM base
      ORDER BY ${order}
      LIMIT $6 OFFSET $7`,
    [
      communityId,
      options.excludeTopicIds ?? [],
      search ? likePattern(search) : null,
      options.role ?? null,
      options.groupId ?? null,
      options.limit,
      options.offset,
    ],
  );
  const total = result.rows[0]?.total ?? (options.offset > 0 ? await countDirectory(db, communityId, options) : 0);
  return { members: result.rows.map(({ total: _total, ...member }) => member), total };
}

/** Total cuando la página pedida queda más allá del final (no hay filas para leerlo). */
async function countDirectory(db: Queryable, communityId: string, options: DirectoryOptions): Promise<number> {
  const search = options.search?.trim();
  const result = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.community_id = $1 AND u.status = 'active'
        AND ($2::text IS NULL OR u.display_name ILIKE $2)
        AND ($3::text IS NULL OR m.role::text = $3)
        AND ($4::uuid IS NULL OR EXISTS (
              SELECT 1 FROM group_members g WHERE g.community_id = $1 AND g.group_id = $4 AND g.user_id = m.user_id))`,
    [communityId, search ? likePattern(search) : null, options.role ?? null, options.groupId ?? null],
  );
  return result.rows[0]?.total ?? 0;
}

/**
 * Valores de los campos de perfil de cuenta que se ven en el miniperfil (show_in_miniprofile), de
 * varias personas a la vez: lo mismo que ya ve cualquiera junto a sus mensajes.
 */
export async function listDirectoryFieldValues(
  db: Queryable,
  communityId: string,
  userIds: string[],
): Promise<{ userId: string; fieldId: string; value: string }[]> {
  if (userIds.length === 0) return [];
  const result = await db.query<{ userId: string; fieldId: string; value: string }>(
    `SELECT v.user_id AS "userId", v.field_id AS "fieldId", v.value
       FROM profile_field_values v
       JOIN profile_fields f ON f.community_id = v.community_id AND f.id = v.field_id
      WHERE v.community_id = $1 AND v.user_id = ANY($2::uuid[])
        AND f.applies_to = 'account' AND f.show_in_miniprofile
      ORDER BY f.position, f.created_at`,
    [communityId, userIds],
  );
  return result.rows;
}

/** Grupos de varias personas a la vez (solo para los administradores: los grupos pueden ser privados). */
export async function listDirectoryGroups(
  db: Queryable,
  communityId: string,
  userIds: string[],
): Promise<{ userId: string; groupId: string; name: string }[]> {
  if (userIds.length === 0) return [];
  const result = await db.query<{ userId: string; groupId: string; name: string }>(
    `SELECT gm.user_id AS "userId", g.id AS "groupId", g.name
       FROM group_members gm
       JOIN groups g ON g.community_id = gm.community_id AND g.id = gm.group_id
      WHERE gm.community_id = $1 AND gm.user_id = ANY($2::uuid[])
      ORDER BY lower(g.name)`,
    [communityId, userIds],
  );
  return result.rows;
}

import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

/**
 * Números cortos de la comunidad para las direcciones /u23 (miembros) y /pj12 (personajes):
 * qué número tiene cada id pedido. Los que no existen (o ya no son de la comunidad) no salen.
 */
export async function listShortIds(
  db: Queryable,
  communityId: string,
  ids: { userIds: string[]; characterIds: string[] },
): Promise<{ users: Record<string, number>; characters: Record<string, number> }> {
  const [users, characters] = await Promise.all([
    ids.userIds.length
      ? db.query<{ id: string; n: number }>(
          `SELECT user_id AS id, member_number AS n FROM memberships WHERE community_id = $1 AND user_id = ANY($2::uuid[])`,
          [communityId, ids.userIds],
        )
      : Promise.resolve({ rows: [] as { id: string; n: number }[] }),
    ids.characterIds.length
      ? db.query<{ id: string; n: number }>(
          `SELECT id, character_number AS n FROM characters WHERE community_id = $1 AND id = ANY($2::uuid[])`,
          [communityId, ids.characterIds],
        )
      : Promise.resolve({ rows: [] as { id: string; n: number }[] }),
  ]);
  return {
    users: Object.fromEntries(users.rows.map((row) => [row.id, row.n])),
    characters: Object.fromEntries(characters.rows.map((row) => [row.id, row.n])),
  };
}

/** El id de un personaje por su número en la comunidad (/pj12). null si no existe. */
export async function findCharacterIdByNumber(db: Queryable, communityId: string, characterNumber: number): Promise<string | null> {
  const result = await db.query<{ id: string }>('SELECT id FROM characters WHERE community_id = $1 AND character_number = $2', [
    communityId,
    characterNumber,
  ]);
  return result.rows[0]?.id ?? null;
}

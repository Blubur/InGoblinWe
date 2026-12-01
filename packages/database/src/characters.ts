import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

const UNIQUE_VIOLATION = '23505';

/** Tope de personajes por persona y comunidad. */
export const MAX_CHARACTERS = 50;

export interface Character {
  id: string;
  userId: string;
  /** Nombre público de la cuenta que lo lleva. */
  ownerName: string;
  name: string;
  avatarUrl: string;
  signature: string;
  bio: string;
  createdAt: Date;
  /** Número del personaje en la comunidad: la dirección corta es /pj<número>. */
  characterNumber: number;
}

export interface CharacterInput {
  name: string;
  avatarUrl?: string;
  signature?: string;
  bio?: string;
}

const COLUMNS = `c.id, c.user_id AS "userId", u.display_name AS "ownerName", c.name, c.avatar_url AS "avatarUrl",
  c.signature, c.bio, c.created_at AS "createdAt", c.character_number AS "characterNumber"`;

export type SaveCharacterResult = { ok: true; character: Character } | { ok: false; reason: 'duplicate' | 'too_many' | 'not_found' };

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

export async function listCharactersOf(db: Queryable, communityId: string, userId: string): Promise<Character[]> {
  const result = await db.query<Character>(
    `SELECT ${COLUMNS} FROM characters c JOIN users u ON u.id = c.user_id
      WHERE c.community_id = $1 AND c.user_id = $2 ORDER BY lower(c.name), c.id`,
    [communityId, userId],
  );
  return result.rows;
}

/** Todos los personajes de la comunidad (para las menciones con @nombre). */
export async function listCommunityCharacterNames(
  db: Queryable,
  communityId: string,
): Promise<{ userId: string; displayName: string }[]> {
  const result = await db.query<{ userId: string; displayName: string }>(
    `SELECT user_id AS "userId", name AS "displayName" FROM characters WHERE community_id = $1`,
    [communityId],
  );
  return result.rows;
}

export async function findCharacter(db: Queryable, communityId: string, id: string): Promise<Character | null> {
  const result = await db.query<Character>(
    `SELECT ${COLUMNS} FROM characters c JOIN users u ON u.id = c.user_id WHERE c.community_id = $1 AND c.id = $2`,
    [communityId, id],
  );
  return result.rows[0] ?? null;
}

export async function createCharacter(
  db: Queryable,
  communityId: string,
  userId: string,
  input: CharacterInput,
): Promise<SaveCharacterResult> {
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO characters (community_id, user_id, name, avatar_url, signature, bio)
       SELECT $1, $2, $3, $4, $5, $6
        WHERE (SELECT count(*) FROM characters WHERE community_id = $1 AND user_id = $2) < $7
       RETURNING id`,
      [communityId, userId, input.name, input.avatarUrl ?? '', input.signature ?? '', input.bio ?? '', MAX_CHARACTERS],
    );
    if (!result.rows[0]) return { ok: false, reason: 'too_many' };
    return { ok: true, character: (await findCharacter(db, communityId, result.rows[0].id))! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

export async function updateCharacter(
  db: Queryable,
  communityId: string,
  id: string,
  changes: Partial<CharacterInput>,
): Promise<SaveCharacterResult> {
  try {
    const result = await db.query(
      `UPDATE characters
          SET name = COALESCE($3, name), avatar_url = COALESCE($4, avatar_url),
              signature = COALESCE($5, signature), bio = COALESCE($6, bio), updated_at = now()
        WHERE community_id = $1 AND id = $2`,
      [communityId, id, changes.name ?? null, changes.avatarUrl ?? null, changes.signature ?? null, changes.bio ?? null],
    );
    if (!result.rowCount) return { ok: false, reason: 'not_found' };
    return { ok: true, character: (await findCharacter(db, communityId, id))! };
  } catch (error) {
    if (isUnique(error)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}

/** Borra un personaje; sus mensajes pasan a mostrarse con la cuenta. */
export async function deleteCharacter(db: Queryable, communityId: string, id: string): Promise<boolean> {
  const result = await db.query(`DELETE FROM characters WHERE community_id = $1 AND id = $2`, [communityId, id]);
  return (result.rowCount ?? 0) > 0;
}

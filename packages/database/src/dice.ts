import type { Pool } from 'pg';

type Queryable = Pick<Pool, 'query'>;

export interface DiceSettings {
  enabled: boolean;
  maxRollsPerPost: number;
  maxDicePerRoll: number;
  /** Dados propios: [{ nombre, etiqueta, caras }]. */
  customDice: { nombre: string; etiqueta: string; caras: string[] }[];
}

export const DEFAULT_DICE_SETTINGS: DiceSettings = { enabled: true, maxRollsPerPost: 5, maxDicePerRoll: 20, customDice: [] };

/** Ajustes de los dados de una comunidad (los de por defecto si nunca se cambiaron). */
export async function getDiceSettings(db: Queryable, communityId: string): Promise<DiceSettings> {
  const result = await db.query<DiceSettings>(
    `SELECT enabled, max_rolls_per_post AS "maxRollsPerPost", max_dice_per_roll AS "maxDicePerRoll", custom_dice AS "customDice"
       FROM dice_settings WHERE community_id = $1`,
    [communityId],
  );
  return result.rows[0] ?? { ...DEFAULT_DICE_SETTINGS };
}

export async function saveDiceSettings(db: Queryable, communityId: string, settings: DiceSettings, userId: string): Promise<DiceSettings> {
  await db.query(
    `INSERT INTO dice_settings (community_id, enabled, max_rolls_per_post, max_dice_per_roll, custom_dice, updated_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (community_id) DO UPDATE
        SET enabled = EXCLUDED.enabled, max_rolls_per_post = EXCLUDED.max_rolls_per_post,
            max_dice_per_roll = EXCLUDED.max_dice_per_roll, custom_dice = EXCLUDED.custom_dice,
            updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [communityId, settings.enabled, settings.maxRollsPerPost, settings.maxDicePerRoll, JSON.stringify(settings.customDice), userId],
  );
  return getDiceSettings(db, communityId);
}

export interface NewDiceRoll {
  notation: string;
  reason: string;
  result: unknown;
  total: number | null;
}

export interface DiceRoll {
  id: string;
  postId: string | null;
  topicId: string | null;
  userId: string | null;
  userName: string | null;
  characterId: string | null;
  notation: string;
  reason: string;
  result: unknown;
  total: number | null;
  createdAt: Date;
}

const COLUMNS = `r.id, r.post_id AS "postId", r.topic_id AS "topicId", r.user_id AS "userId", u.display_name AS "userName",
  r.character_id AS "characterId", r.notation, r.reason, r.result, r.total, r.created_at AS "createdAt"`;

/** Guarda las tiradas de un mensaje recién publicado (en orden). */
export async function insertDiceRolls(
  db: Queryable,
  communityId: string,
  context: { postId: string; topicId: string; userId: string; characterId: string | null },
  rolls: NewDiceRoll[],
): Promise<DiceRoll[]> {
  const ids: string[] = [];
  for (const roll of rolls) {
    // created_at con microsegundos distintos: el orden de las tiradas se conserva.
    const result = await db.query<{ id: string }>(
      `INSERT INTO dice_rolls (community_id, post_id, topic_id, user_id, character_id, notation, reason, result, total, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, clock_timestamp()) RETURNING id`,
      [communityId, context.postId, context.topicId, context.userId, context.characterId, roll.notation, roll.reason, JSON.stringify(roll.result), roll.total],
    );
    ids.push(result.rows[0]!.id);
  }
  if (ids.length === 0) return [];
  const saved = await db.query<DiceRoll>(
    `SELECT ${COLUMNS} FROM dice_rolls r LEFT JOIN users u ON u.id = r.user_id WHERE r.community_id = $1 AND r.id = ANY($2::uuid[]) ORDER BY r.created_at, r.id`,
    [communityId, ids],
  );
  return saved.rows;
}

/** Tiradas de varios mensajes: id del mensaje → sus tiradas en orden. */
export async function listDiceRollsForPosts(db: Queryable, communityId: string, postIds: string[]): Promise<Map<string, DiceRoll[]>> {
  const map = new Map<string, DiceRoll[]>();
  if (postIds.length === 0) return map;
  const result = await db.query<DiceRoll>(
    `SELECT ${COLUMNS} FROM dice_rolls r LEFT JOIN users u ON u.id = r.user_id
      WHERE r.community_id = $1 AND r.post_id = ANY($2::uuid[]) ORDER BY r.created_at, r.id`,
    [communityId, postIds],
  );
  for (const roll of result.rows) {
    const list = map.get(roll.postId!) ?? [];
    list.push(roll);
    map.set(roll.postId!, list);
  }
  return map;
}

export interface DiceLogEntry extends DiceRoll {
  topicTitle: string | null;
}

/** Registro de tiradas de la comunidad, de la más reciente a la más antigua (opcionalmente de una persona). */
export async function listDiceLog(
  db: Queryable,
  communityId: string,
  options: { userId?: string; limit: number; offset: number },
): Promise<DiceLogEntry[]> {
  const result = await db.query<DiceLogEntry>(
    `SELECT ${COLUMNS}, t.title AS "topicTitle"
       FROM dice_rolls r LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN topics t ON t.community_id = r.community_id AND t.id = r.topic_id
      WHERE r.community_id = $1 AND ($2::uuid IS NULL OR r.user_id = $2)
      ORDER BY r.created_at DESC, r.id DESC LIMIT $3 OFFSET $4`,
    [communityId, options.userId ?? null, options.limit, options.offset],
  );
  return result.rows;
}

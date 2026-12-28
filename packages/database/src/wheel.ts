import type { Pool } from 'pg';
import { createShopItem, grantWheelPrize, type ShopItemInput } from './economy';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

export const WHEEL_TIERS = ['muy_buena', 'buena', 'regular', 'mala', 'muy_mala'] as const;
export type WheelTier = (typeof WHEEL_TIERS)[number];

/** Horas entre un giro y el siguiente de la misma persona. */
export const WHEEL_HOURS = 24;

export interface WheelSlotInput {
  itemId: string;
  tier: WheelTier;
}

export interface WheelSlot extends WheelSlotInput {
  name: string;
  description: string;
  imageUrl: string;
}

export interface WheelSpin {
  id: string;
  userId: string | null;
  userName: string | null;
  itemName: string;
  tier: WheelTier;
  createdAt: Date;
}

export async function getWheel(db: Queryable, communityId: string): Promise<{ enabled: boolean; slots: WheelSlot[] }> {
  const [settings, slots] = await Promise.all([
    db.query<{ enabled: boolean }>('SELECT enabled FROM wheel_settings WHERE community_id = $1', [communityId]),
    db.query<WheelSlot>(
      `SELECT s.item_id AS "itemId", s.tier, i.name, i.description, i.image_url AS "imageUrl"
         FROM wheel_slots s JOIN shop_items i ON i.community_id = s.community_id AND i.id = s.item_id
        WHERE s.community_id = $1 ORDER BY s.position`,
      [communityId],
    ),
  ]);
  return { enabled: settings.rows[0]?.enabled ?? false, slots: slots.rows };
}

async function writeWheel(db: Queryable, communityId: string, input: { enabled: boolean; slots: WheelSlotInput[] }, userId: string): Promise<void> {
  await db.query(
    `INSERT INTO wheel_settings (community_id, enabled, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (community_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [communityId, input.enabled, userId],
  );
  await db.query('DELETE FROM wheel_slots WHERE community_id = $1', [communityId]);
  await db.query(
    `INSERT INTO wheel_slots (community_id, position, item_id, tier)
     SELECT $1, (n - 1)::int, item_id, tier FROM unnest($2::uuid[], $3::text[]) WITH ORDINALITY AS t (item_id, tier, n)`,
    [communityId, input.slots.map((slot) => slot.itemId), input.slots.map((slot) => slot.tier)],
  );
}

/** Guarda si está activa y sustituye las casillas. invalid_item: algún artículo no es de la comunidad. */
export async function saveWheel(
  pool: Pool,
  communityId: string,
  input: { enabled: boolean; slots: WheelSlotInput[] },
  userId: string,
): Promise<'ok' | 'invalid_item'> {
  try {
    await withTransaction(pool, (client) => writeWheel(client, communityId, input, userId));
    return 'ok';
  } catch (error) {
    if ((error as { code?: string }).code === '23503') return 'invalid_item';
    throw error;
  }
}

/**
 * Llena una ruleta vacía con artículos nuevos (los que ya existan con el mismo nombre se
 * aprovechan). Queda sin activar. false: ya tenía casillas.
 */
export async function fillWheel(
  pool: Pool,
  communityId: string,
  prizes: { item: ShopItemInput; tier: WheelTier }[],
  userId: string,
): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    // Un solo relleno a la vez por comunidad.
    await client.query('SELECT id FROM communities WHERE id = $1 FOR UPDATE', [communityId]);
    const current = await client.query('SELECT 1 FROM wheel_slots WHERE community_id = $1 LIMIT 1', [communityId]);
    if (current.rows.length > 0) return false;
    const slots: WheelSlotInput[] = [];
    for (const { item, tier } of prizes) {
      const found = await client.query<{ id: string }>('SELECT id FROM shop_items WHERE community_id = $1 AND name = $2 ORDER BY created_at LIMIT 1', [
        communityId,
        item.name,
      ]);
      slots.push({ itemId: found.rows[0]?.id ?? (await createShopItem(client, communityId, item)).id, tier });
    }
    await writeWheel(client, communityId, { enabled: false, slots }, userId);
    return true;
  });
}

/** Cuándo puede volver a girar (null: ya puede). */
export async function nextWheelSpin(db: Queryable, communityId: string, userId: string): Promise<Date | null> {
  const result = await db.query<{ next: Date }>(
    `SELECT created_at + make_interval(hours => $3) AS next FROM wheel_spins
      WHERE community_id = $1 AND user_id = $2 AND created_at > clock_timestamp() - make_interval(hours => $3)
      ORDER BY created_at DESC LIMIT 1`,
    [communityId, userId, WHEEL_HOURS],
  );
  return result.rows[0]?.next ?? null;
}

export type SpinResult =
  | { ok: true; index: number; slot: WheelSlot; nextSpinAt: Date }
  | { ok: false; reason: 'too_soon'; nextSpinAt: Date }
  | { ok: false; reason: 'disabled' | 'not_member' };

/**
 * Un giro: comprueba las 24 horas, saca una casilla y mete el artículo en el inventario, todo en la
 * misma transacción. pick devuelve un número entre 0 y total - 1.
 */
export async function spinWheel(pool: Pool, communityId: string, userId: string, pick: (total: number) => number): Promise<SpinResult> {
  return withTransaction(pool, async (client): Promise<SpinResult> => {
    // Dos giros a la vez de la misma persona van en fila: el segundo ya ve el primero.
    const member = await client.query('SELECT 1 FROM memberships WHERE community_id = $1 AND user_id = $2 FOR UPDATE', [communityId, userId]);
    if (member.rows.length === 0) return { ok: false, reason: 'not_member' };
    const wait = await nextWheelSpin(client, communityId, userId);
    if (wait) return { ok: false, reason: 'too_soon', nextSpinAt: wait };
    const wheel = await getWheel(client, communityId);
    if (!wheel.enabled || wheel.slots.length < 2) return { ok: false, reason: 'disabled' };
    const index = pick(wheel.slots.length);
    const slot = wheel.slots[index]!;
    await grantWheelPrize(client, communityId, userId, { id: slot.itemId, name: slot.name });
    const spin = await client.query<{ next: Date }>(
      `INSERT INTO wheel_spins (community_id, user_id, item_id, item_name, tier, created_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp()) RETURNING created_at + make_interval(hours => $6) AS next`,
      [communityId, userId, slot.itemId, slot.name, slot.tier, WHEEL_HOURS],
    );
    return { ok: true, index, slot, nextSpinAt: spin.rows[0]!.next };
  });
}

/** Los últimos giros de la comunidad, del más reciente al más antiguo. */
export async function listWheelSpins(db: Queryable, communityId: string, limit: number): Promise<WheelSpin[]> {
  const result = await db.query<WheelSpin>(
    `SELECT s.id, s.user_id AS "userId", u.display_name AS "userName", s.item_name AS "itemName", s.tier, s.created_at AS "createdAt"
       FROM wheel_spins s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.community_id = $1 ORDER BY s.created_at DESC, s.id DESC LIMIT $2`,
    [communityId, limit],
  );
  return result.rows;
}

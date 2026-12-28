import type { Pool, PoolClient } from 'pg';
import { withTransaction } from './transaction';

type Queryable = Pick<Pool, 'query'>;

const FOREIGN_KEY_VIOLATION = '23503';

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}

/** Abortar una transacción con un motivo conocido. */
class Abort<R extends string> extends Error {
  constructor(readonly reason: R) {
    super(reason);
  }
}

// ---------- Ajustes ----------

export interface EconomyForumRule {
  forumId: string;
  pointsPerTopic: number | null;
  pointsPerReply: number | null;
}

/** Un rango: lo tiene quien alcanza su mínimo (y no el del siguiente). */
export interface EconomyRank {
  nombre: string;
  minimo: number;
}

/** Con qué se miden los rangos y la clasificación. ganados: todo lo recibido salvo lo gastado en la tienda. */
export type RankBasis = 'ganados' | 'saldo' | 'mensajes';

export interface EconomySettings {
  enabled: boolean;
  currency: string;
  pointsPerTopic: number;
  pointsPerReply: number;
  dailyCap: number | null;
  minChars: number;
  publicInventories: boolean;
  forumRules: EconomyForumRule[];
  /** Quitar los puntos de un mensaje al borrarlo. */
  revokeOnDelete: boolean;
  ranks: EconomyRank[];
  rankBasis: RankBasis;
}

/** Lo que se guarda: los ajustes de la segunda parte son opcionales (si faltan, se conservan). */
export type EconomySettingsInput = Omit<EconomySettings, 'revokeOnDelete' | 'ranks' | 'rankBasis'> &
  Partial<Pick<EconomySettings, 'revokeOnDelete' | 'ranks' | 'rankBasis'>>;

export const DEFAULT_ECONOMY_SETTINGS: EconomySettings = {
  enabled: false,
  currency: 'puntos',
  pointsPerTopic: 10,
  pointsPerReply: 5,
  dailyCap: null,
  minChars: 0,
  publicInventories: true,
  forumRules: [],
  revokeOnDelete: true,
  ranks: [],
  rankBasis: 'ganados',
};

/** El rango que corresponde a un valor (el de mayor mínimo alcanzado), o null si no llega a ninguno. */
export function rankFor(ranks: EconomyRank[], value: number): string | null {
  let best: EconomyRank | null = null;
  for (const rank of ranks) if (value >= rank.minimo && (!best || rank.minimo > best.minimo)) best = rank;
  return best?.nombre ?? null;
}

export async function getEconomySettings(db: Queryable, communityId: string): Promise<EconomySettings> {
  const [settings, rules] = await Promise.all([
    db.query<Omit<EconomySettings, 'forumRules'>>(
      `SELECT enabled, currency, points_per_topic AS "pointsPerTopic", points_per_reply AS "pointsPerReply", daily_cap AS "dailyCap",
              min_chars AS "minChars", public_inventories AS "publicInventories", revoke_on_delete AS "revokeOnDelete",
              ranks, rank_basis AS "rankBasis"
         FROM economy_settings WHERE community_id = $1`,
      [communityId],
    ),
    db.query<EconomyForumRule>(
      `SELECT forum_id AS "forumId", points_per_topic AS "pointsPerTopic", points_per_reply AS "pointsPerReply"
         FROM economy_forum_rules WHERE community_id = $1`,
      [communityId],
    ),
  ]);
  const base = settings.rows[0] ?? { ...DEFAULT_ECONOMY_SETTINGS };
  return { ...base, forumRules: rules.rows };
}

export type SaveEconomyResult = { ok: true; settings: EconomySettings } | { ok: false; reason: 'invalid_forum' };

/** Guarda los ajustes y sustituye las reglas por foro. Los ajustes opcionales que falten se conservan. */
export async function saveEconomySettings(pool: Pool, communityId: string, settings: EconomySettingsInput, userId: string): Promise<SaveEconomyResult> {
  const current = await getEconomySettings(pool, communityId);
  const ranks = [...(settings.ranks ?? current.ranks)].sort((a, b) => a.minimo - b.minimo);
  try {
    await withTransaction(pool, async (client) => {
      await client.query(
        `INSERT INTO economy_settings (community_id, enabled, currency, points_per_topic, points_per_reply, daily_cap, min_chars, public_inventories, updated_by,
                                       revoke_on_delete, ranks, rank_basis)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)
         ON CONFLICT (community_id) DO UPDATE SET
           enabled = EXCLUDED.enabled, currency = EXCLUDED.currency, points_per_topic = EXCLUDED.points_per_topic,
           points_per_reply = EXCLUDED.points_per_reply, daily_cap = EXCLUDED.daily_cap, min_chars = EXCLUDED.min_chars,
           public_inventories = EXCLUDED.public_inventories, updated_by = EXCLUDED.updated_by,
           revoke_on_delete = EXCLUDED.revoke_on_delete, ranks = EXCLUDED.ranks, rank_basis = EXCLUDED.rank_basis, updated_at = now()`,
        [
          communityId,
          settings.enabled,
          settings.currency,
          settings.pointsPerTopic,
          settings.pointsPerReply,
          settings.dailyCap,
          settings.minChars,
          settings.publicInventories,
          userId,
          settings.revokeOnDelete ?? current.revokeOnDelete,
          JSON.stringify(ranks),
          settings.rankBasis ?? current.rankBasis,
        ],
      );
      await client.query('DELETE FROM economy_forum_rules WHERE community_id = $1', [communityId]);
      for (const rule of settings.forumRules) {
        await client.query(
          `INSERT INTO economy_forum_rules (community_id, forum_id, points_per_topic, points_per_reply) VALUES ($1, $2, $3, $4)`,
          [communityId, rule.forumId, rule.pointsPerTopic, rule.pointsPerReply],
        );
      }
    });
  } catch (error) {
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'invalid_forum' };
    throw error;
  }
  return { ok: true, settings: await getEconomySettings(pool, communityId) };
}

// ---------- Saldos y movimientos ----------

export async function getPointsBalance(db: Queryable, communityId: string, userId: string): Promise<number> {
  const result = await db.query<{ balance: string }>('SELECT balance FROM points_balances WHERE community_id = $1 AND user_id = $2', [communityId, userId]);
  return Number(result.rows[0]?.balance ?? 0);
}

/**
 * Cambia un saldo (dentro de una transacción). Devuelve el saldo nuevo, o null si se quedaría en
 * negativo. La fila queda bloqueada hasta el final de la transacción.
 */
async function changeBalance(client: PoolClient, communityId: string, userId: string, delta: number): Promise<number | null> {
  await client.query('INSERT INTO points_balances (community_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [communityId, userId]);
  const result = await client.query<{ balance: string }>(
    `UPDATE points_balances SET balance = balance + $3 WHERE community_id = $1 AND user_id = $2 AND balance + $3 >= 0 RETURNING balance`,
    [communityId, userId, delta],
  );
  return result.rows[0] ? Number(result.rows[0].balance) : null;
}

/**
 * Puntos por publicar un mensaje: una sola vez por mensaje (aunque se llame dos veces) y, con
 * dailyCap, sin pasar del máximo diario. Devuelve los puntos dados (0 si ninguno).
 */
export async function awardPostPoints(
  pool: Pool,
  communityId: string,
  input: { userId: string; postId: string; kind: 'tema' | 'respuesta'; amount: number; dailyCap: number | null },
): Promise<number> {
  if (input.amount <= 0) return 0;
  return withTransaction(pool, async (client) => {
    // Bloquea el saldo de la persona: dos mensajes a la vez no se saltan el máximo diario.
    await client.query('INSERT INTO points_balances (community_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [communityId, input.userId]);
    await client.query('SELECT 1 FROM points_balances WHERE community_id = $1 AND user_id = $2 FOR UPDATE', [communityId, input.userId]);
    let amount = input.amount;
    if (input.dailyCap !== null) {
      const today = await client.query<{ total: string }>(
        `SELECT COALESCE(sum(amount), 0) AS total FROM points_ledger
          WHERE community_id = $1 AND user_id = $2 AND kind IN ('tema', 'respuesta') AND created_at >= date_trunc('day', now())`,
        [communityId, input.userId],
      );
      amount = Math.min(amount, input.dailyCap - Number(today.rows[0]?.total ?? 0));
      if (amount <= 0) return 0;
    }
    const inserted = await client.query(
      `INSERT INTO points_ledger (community_id, user_id, amount, kind, post_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (community_id, post_id) WHERE post_id IS NOT NULL AND kind IN ('tema', 'respuesta') DO NOTHING`,
      [communityId, input.userId, amount, input.kind, input.postId],
    );
    if ((inserted.rowCount ?? 0) === 0) return 0;
    await changeBalance(client, communityId, input.userId, amount);
    return amount;
  });
}

/**
 * Quita los puntos que dieron unos mensajes (al borrarlos): un movimiento «anulacion» por mensaje,
 * como mucho uno, y nunca más de lo que queda en el saldo. Devuelve el total quitado por persona.
 */
export async function revokePostPoints(pool: Pool, communityId: string, postIds: string[]): Promise<Map<string, number>> {
  const removed = new Map<string, number>();
  if (postIds.length === 0) return removed;
  const awarded = await pool.query<{ postId: string; userId: string; amount: string }>(
    `SELECT l.post_id AS "postId", l.user_id AS "userId", l.amount FROM points_ledger l
      WHERE l.community_id = $1 AND l.post_id = ANY($2::uuid[]) AND l.kind IN ('tema', 'respuesta') AND l.user_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM points_ledger a WHERE a.community_id = l.community_id AND a.post_id = l.post_id AND a.kind = 'anulacion')`,
    [communityId, postIds],
  );
  for (const row of awarded.rows) {
    const taken = await withTransaction(pool, async (client): Promise<number> => {
      await client.query('INSERT INTO points_balances (community_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [communityId, row.userId]);
      const locked = await client.query<{ balance: string }>(
        'SELECT balance FROM points_balances WHERE community_id = $1 AND user_id = $2 FOR UPDATE',
        [communityId, row.userId],
      );
      const amount = Math.min(Number(row.amount), Number(locked.rows[0]?.balance ?? 0));
      if (amount <= 0) return 0;
      const inserted = await client.query(
        `INSERT INTO points_ledger (community_id, user_id, amount, kind, post_id, note)
         VALUES ($1, $2, $3, 'anulacion', $4, 'Mensaje borrado')
         ON CONFLICT (community_id, post_id) WHERE post_id IS NOT NULL AND kind = 'anulacion' DO NOTHING`,
        [communityId, row.userId, -amount, row.postId],
      );
      if ((inserted.rowCount ?? 0) === 0) return 0;
      await changeBalance(client, communityId, row.userId, -amount);
      return amount;
    });
    if (taken > 0) removed.set(row.userId, (removed.get(row.userId) ?? 0) + taken);
  }
  return removed;
}

export type AdjustPointsResult = { ok: true; balance: number } | { ok: false; reason: 'insufficient' | 'not_member' };

/** Ajuste a mano (sumar o quitar), con su nota. No deja saldos negativos. */
export async function adjustPoints(
  pool: Pool,
  communityId: string,
  input: { userId: string; amount: number; note: string; by: string },
): Promise<AdjustPointsResult> {
  try {
    return await withTransaction(pool, async (client): Promise<AdjustPointsResult> => {
      const balance = await changeBalance(client, communityId, input.userId, input.amount);
      if (balance === null) throw new Abort('insufficient');
      await client.query(
        `INSERT INTO points_ledger (community_id, user_id, amount, kind, note, created_by) VALUES ($1, $2, $3, 'ajuste', $4, $5)`,
        [communityId, input.userId, input.amount, input.note, input.by],
      );
      return { ok: true, balance };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as 'insufficient' };
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

export interface LedgerEntry {
  id: string;
  userId: string | null;
  userName: string | null;
  amount: number;
  kind: 'tema' | 'respuesta' | 'compra' | 'ajuste' | 'anulacion';
  postId: string | null;
  itemId: string | null;
  note: string;
  createdByName: string | null;
  createdAt: Date;
}

export async function listPointsLedger(
  db: Queryable,
  communityId: string,
  options: { userId?: string; limit: number; offset: number },
): Promise<LedgerEntry[]> {
  const result = await db.query<LedgerEntry & { amount: string }>(
    `SELECT l.id, l.user_id AS "userId", u.display_name AS "userName", l.amount, l.kind, l.post_id AS "postId", l.item_id AS "itemId",
            l.note, c.display_name AS "createdByName", l.created_at AS "createdAt"
       FROM points_ledger l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users c ON c.id = l.created_by
      WHERE l.community_id = $1 AND ($2::uuid IS NULL OR l.user_id = $2)
      ORDER BY l.created_at DESC, l.id DESC LIMIT $3 OFFSET $4`,
    [communityId, options.userId ?? null, options.limit, options.offset],
  );
  return result.rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** Cifras de un miembro para los rangos y la clasificación. */
export interface MemberStanding {
  userId: string;
  userName: string;
  avatarUrl: string;
  balance: number;
  /** Todo lo recibido (publicar, ajustes, anulaciones) salvo lo gastado en la tienda. */
  earned: number;
  /** Mensajes publicados (sin los borrados). */
  posts: number;
}

/**
 * Cifras de los miembros activos: de unos concretos (userIds), o los primeros por la medida
 * elegida (solo quien tiene algo en esa medida).
 */
export async function listMemberStandings(
  db: Queryable,
  communityId: string,
  options: { userIds?: string[]; orderBy: RankBasis; limit: number; offset?: number },
): Promise<MemberStanding[]> {
  const result = await db.query<{ userId: string; userName: string; avatarUrl: string; balance: string; earned: string; posts: number }>(
    `SELECT * FROM (
       SELECT m.user_id AS "userId", u.display_name AS "userName", COALESCE(u.avatar_url, '') AS "avatarUrl",
              COALESCE(b.balance, 0) AS balance,
              COALESCE((SELECT sum(l.amount) FROM points_ledger l
                         WHERE l.community_id = m.community_id AND l.user_id = m.user_id AND l.kind <> 'compra'), 0) AS earned,
              (SELECT count(*)::int FROM posts p
                WHERE p.community_id = m.community_id AND p.author_id = m.user_id AND p.deleted_at IS NULL) AS posts
         FROM memberships m
         JOIN users u ON u.id = m.user_id AND u.status = 'active'
         LEFT JOIN points_balances b ON b.community_id = m.community_id AND b.user_id = m.user_id
        WHERE m.community_id = $1 AND ($2::uuid[] IS NULL OR m.user_id = ANY($2::uuid[]))
     ) s
     WHERE $2::uuid[] IS NOT NULL OR (CASE $3 WHEN 'saldo' THEN s.balance WHEN 'mensajes' THEN s.posts ELSE s.earned END) > 0
     ORDER BY (CASE $3 WHEN 'saldo' THEN s.balance WHEN 'mensajes' THEN s.posts ELSE s.earned END) DESC, lower(s."userName"), s."userId"
     LIMIT $4 OFFSET $5`,
    [communityId, options.userIds ?? null, options.orderBy, options.limit, options.offset ?? 0],
  );
  return result.rows.map((row) => ({ ...row, balance: Number(row.balance), earned: Number(row.earned) }));
}

/** El valor de un miembro en la medida de los rangos. */
export function standingValue(standing: Pick<MemberStanding, 'balance' | 'earned' | 'posts'>, basis: RankBasis): number {
  return basis === 'saldo' ? standing.balance : basis === 'mensajes' ? standing.posts : standing.earned;
}

/** Quienes más puntos tienen. */
export async function listTopBalances(db: Queryable, communityId: string, limit: number): Promise<{ userId: string; userName: string; balance: number }[]> {
  const result = await db.query<{ userId: string; userName: string; balance: string }>(
    `SELECT b.user_id AS "userId", u.display_name AS "userName", b.balance
       FROM points_balances b JOIN users u ON u.id = b.user_id
      WHERE b.community_id = $1 AND b.balance > 0 ORDER BY b.balance DESC, u.display_name LIMIT $2`,
    [communityId, limit],
  );
  return result.rows.map((row) => ({ ...row, balance: Number(row.balance) }));
}

// ---------- Tienda ----------

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  price: number;
  stock: number | null;
  perUserLimit: number | null;
  stackable: boolean;
  forSale: boolean;
  transferable: boolean;
  consumable: boolean;
  position: number;
  createdAt: Date;
}

export type ShopItemInput = Omit<ShopItem, 'id' | 'createdAt'>;

const ITEM_COLUMNS = `i.id, i.name, i.description, i.image_url AS "imageUrl", i.price, i.stock, i.per_user_limit AS "perUserLimit",
  i.stackable, i.for_sale AS "forSale", i.transferable, i.consumable, i.position, i.created_at AS "createdAt"`;

/** Artículos (con onlyForSale, solo los que se venden), con cuántos tiene ownerId. */
export async function listShopItems(
  db: Queryable,
  communityId: string,
  options: { onlyForSale: boolean; ownerId?: string },
): Promise<(ShopItem & { owned: number })[]> {
  const result = await db.query<ShopItem & { owned: number }>(
    `SELECT ${ITEM_COLUMNS}, COALESCE(inv.quantity, 0) AS owned
       FROM shop_items i
       LEFT JOIN inventory_items inv ON inv.community_id = i.community_id AND inv.item_id = i.id AND inv.user_id = $3
      WHERE i.community_id = $1 AND (NOT $2 OR i.for_sale)
      ORDER BY i.position, lower(i.name), i.id`,
    [communityId, options.onlyForSale, options.ownerId ?? null],
  );
  return result.rows;
}

export async function findShopItem(db: Queryable, communityId: string, itemId: string): Promise<ShopItem | null> {
  const result = await db.query<ShopItem>(`SELECT ${ITEM_COLUMNS} FROM shop_items i WHERE i.community_id = $1 AND i.id = $2`, [communityId, itemId]);
  return result.rows[0] ?? null;
}

export async function createShopItem(db: Queryable, communityId: string, input: ShopItemInput): Promise<ShopItem> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO shop_items (community_id, name, description, image_url, price, stock, per_user_limit, stackable, for_sale, transferable, consumable, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [
      communityId,
      input.name,
      input.description,
      input.imageUrl,
      input.price,
      input.stock,
      input.perUserLimit,
      input.stackable,
      input.forSale,
      input.transferable,
      input.consumable,
      input.position,
    ],
  );
  return (await findShopItem(db, communityId, result.rows[0]!.id))!;
}

export async function updateShopItem(db: Queryable, communityId: string, itemId: string, input: ShopItemInput): Promise<ShopItem | null> {
  const result = await db.query(
    `UPDATE shop_items SET name = $3, description = $4, image_url = $5, price = $6, stock = $7, per_user_limit = $8, stackable = $9,
            for_sale = $10, transferable = $11, consumable = $12, position = $13
      WHERE community_id = $1 AND id = $2`,
    [
      communityId,
      itemId,
      input.name,
      input.description,
      input.imageUrl,
      input.price,
      input.stock,
      input.perUserLimit,
      input.stackable,
      input.forSale,
      input.transferable,
      input.consumable,
      input.position,
    ],
  );
  if ((result.rowCount ?? 0) === 0) return null;
  return findShopItem(db, communityId, itemId);
}

/** Borra un artículo que nadie tiene ('in_use' si alguien lo tiene: hay que retirarlo de la venta). */
export async function deleteShopItem(db: Queryable, communityId: string, itemId: string): Promise<'ok' | 'not_found' | 'in_use'> {
  try {
    const result = await db.query('DELETE FROM shop_items WHERE community_id = $1 AND id = $2', [communityId, itemId]);
    return (result.rowCount ?? 0) > 0 ? 'ok' : 'not_found';
  } catch (error) {
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return 'in_use';
    throw error;
  }
}

// ---------- Inventarios ----------

export interface InventoryEntry extends ShopItem {
  quantity: number;
  acquiredAt: Date;
}

export async function listInventory(db: Queryable, communityId: string, userId: string): Promise<InventoryEntry[]> {
  const result = await db.query<InventoryEntry>(
    `SELECT ${ITEM_COLUMNS}, inv.quantity, inv.acquired_at AS "acquiredAt"
       FROM inventory_items inv JOIN shop_items i ON i.community_id = inv.community_id AND i.id = inv.item_id
      WHERE inv.community_id = $1 AND inv.user_id = $2
      ORDER BY i.position, lower(i.name), i.id`,
    [communityId, userId],
  );
  return result.rows;
}

type LockedItem = ShopItem;

async function lockItem(client: PoolClient, communityId: string, itemId: string): Promise<LockedItem | null> {
  const result = await client.query<LockedItem>(`SELECT ${ITEM_COLUMNS} FROM shop_items i WHERE i.community_id = $1 AND i.id = $2 FOR UPDATE`, [
    communityId,
    itemId,
  ]);
  return result.rows[0] ?? null;
}

async function ownedQuantity(client: PoolClient, communityId: string, userId: string, itemId: string): Promise<number> {
  const result = await client.query<{ quantity: number }>(
    'SELECT quantity FROM inventory_items WHERE community_id = $1 AND user_id = $2 AND item_id = $3 FOR UPDATE',
    [communityId, userId, itemId],
  );
  return result.rows[0]?.quantity ?? 0;
}

/** Cuántos puede tener cada miembro: 1 si no es apilable; si no, su límite (o sin límite). */
export function holdLimit(item: Pick<ShopItem, 'stackable' | 'perUserLimit'>): number {
  if (!item.stackable) return 1;
  return item.perUserLimit ?? Number.POSITIVE_INFINITY;
}

async function addToInventory(client: PoolClient, communityId: string, userId: string, itemId: string, quantity: number): Promise<number> {
  const result = await client.query<{ quantity: number }>(
    `INSERT INTO inventory_items (community_id, user_id, item_id, quantity) VALUES ($1, $2, $3, $4)
     ON CONFLICT (community_id, user_id, item_id) DO UPDATE SET quantity = inventory_items.quantity + EXCLUDED.quantity
     RETURNING quantity`,
    [communityId, userId, itemId, quantity],
  );
  return result.rows[0]!.quantity;
}

/** Quita cantidad (dentro de una transacción, ya comprobado que la hay). Devuelve lo que queda. */
async function removeFromInventory(client: PoolClient, communityId: string, userId: string, itemId: string, quantity: number): Promise<number> {
  // Si no va a quedar nada, la fila se borra directamente: la tabla no admite cantidades de 0
  // (CHECK quantity > 0), así que restar primero y borrar después fallaría al quitar las últimas.
  const removed = await client.query(
    'DELETE FROM inventory_items WHERE community_id = $1 AND user_id = $2 AND item_id = $3 AND quantity <= $4',
    [communityId, userId, itemId, quantity],
  );
  if ((removed.rowCount ?? 0) > 0) return 0;
  const result = await client.query<{ quantity: number }>(
    `UPDATE inventory_items SET quantity = quantity - $4 WHERE community_id = $1 AND user_id = $2 AND item_id = $3 RETURNING quantity`,
    [communityId, userId, itemId, quantity],
  );
  return result.rows[0]?.quantity ?? 0;
}

async function logMovement(
  client: PoolClient,
  communityId: string,
  movement: { userId: string; item: Pick<ShopItem, 'id' | 'name'>; quantity: number; kind: InventoryMovement['kind']; otherUserId?: string; note?: string; by: string | null },
): Promise<void> {
  await client.query(
    `INSERT INTO inventory_movements (community_id, user_id, item_id, quantity, kind, other_user_id, item_name, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      communityId,
      movement.userId,
      movement.item.id,
      movement.quantity,
      movement.kind,
      movement.otherUserId ?? null,
      movement.item.name,
      movement.note ?? '',
      movement.by,
    ],
  );
}

export type BuyResult =
  | { ok: true; balance: number; owned: number; item: ShopItem }
  | { ok: false; reason: 'not_found' | 'not_for_sale' | 'out_of_stock' | 'limit' | 'insufficient' | 'not_member' };

/**
 * Compra automática: comprueba que se vende, las existencias, el límite por persona y el saldo; cobra,
 * descuenta existencias, lo entrega al inventario y lo registra todo. Todo o nada.
 */
export async function buyShopItem(pool: Pool, communityId: string, input: { userId: string; itemId: string; quantity: number }): Promise<BuyResult> {
  type Reason = Exclude<BuyResult, { ok: true }>['reason'];
  try {
    return await withTransaction(pool, async (client): Promise<BuyResult> => {
      const item = await lockItem(client, communityId, input.itemId);
      if (!item) throw new Abort<Reason>('not_found');
      if (!item.forSale) throw new Abort<Reason>('not_for_sale');
      if (item.stock !== null && item.stock < input.quantity) throw new Abort<Reason>('out_of_stock');
      const owned = await ownedQuantity(client, communityId, input.userId, item.id);
      if (owned + input.quantity > holdLimit(item)) throw new Abort<Reason>('limit');
      const cost = item.price * input.quantity;
      let balance = await getPointsBalance(client, communityId, input.userId);
      if (cost > 0) {
        const after = await changeBalance(client, communityId, input.userId, -cost);
        if (after === null) throw new Abort<Reason>('insufficient');
        balance = after;
        await client.query(
          `INSERT INTO points_ledger (community_id, user_id, amount, kind, item_id, note, created_by) VALUES ($1, $2, $3, 'compra', $4, $5, $2)`,
          [communityId, input.userId, -cost, item.id, `${input.quantity} × ${item.name}`],
        );
      }
      if (item.stock !== null) {
        await client.query('UPDATE shop_items SET stock = stock - $3 WHERE community_id = $1 AND id = $2', [communityId, item.id, input.quantity]);
      }
      const now = await addToInventory(client, communityId, input.userId, item.id, input.quantity);
      await logMovement(client, communityId, { userId: input.userId, item, quantity: input.quantity, kind: 'compra', by: input.userId });
      return { ok: true, balance, owned: now, item: { ...item, stock: item.stock === null ? null : item.stock - input.quantity } };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as Reason };
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

export type InventoryChangeResult =
  /** quantity: cuántos le quedan a quien cambió; itemName: el artículo (para los avisos). */
  | { ok: true; quantity: number; itemName?: string }
  | { ok: false; reason: 'not_found' | 'not_enough' | 'limit' | 'not_transferable' | 'not_consumable' | 'not_member' | 'same_user' };

/** Entregar (cantidad positiva) o retirar (negativa) un artículo a mano, con su nota. */
export async function grantInventoryItem(
  pool: Pool,
  communityId: string,
  input: { userId: string; itemId: string; quantity: number; note: string; by: string },
): Promise<InventoryChangeResult> {
  type Reason = Exclude<InventoryChangeResult, { ok: true }>['reason'];
  try {
    return await withTransaction(pool, async (client): Promise<InventoryChangeResult> => {
      const item = await lockItem(client, communityId, input.itemId);
      if (!item) throw new Abort<Reason>('not_found');
      const owned = await ownedQuantity(client, communityId, input.userId, item.id);
      let quantity: number;
      if (input.quantity > 0) {
        // Los no apilables, como mucho uno (el límite por persona de la tienda no se aplica a lo que da un administrador).
        if (!item.stackable && owned + input.quantity > 1) throw new Abort<Reason>('limit');
        quantity = await addToInventory(client, communityId, input.userId, item.id, input.quantity);
        await logMovement(client, communityId, { userId: input.userId, item, quantity: input.quantity, kind: 'entrega', note: input.note, by: input.by });
      } else {
        if (owned < -input.quantity) throw new Abort<Reason>('not_enough');
        quantity = await removeFromInventory(client, communityId, input.userId, item.id, -input.quantity);
        await logMovement(client, communityId, { userId: input.userId, item, quantity: input.quantity, kind: 'retirada', note: input.note, by: input.by });
      }
      return { ok: true, quantity, itemName: item.name };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as Reason };
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

/** El premio de la ruleta: entra en el inventario y queda en el registro (dentro de la transacción del giro). */
export async function grantWheelPrize(client: PoolClient, communityId: string, userId: string, item: { id: string; name: string }): Promise<void> {
  await addToInventory(client, communityId, userId, item.id, 1);
  await logMovement(client, communityId, { userId, item, quantity: 1, kind: 'entrega', note: 'Ruleta del día', by: null });
}

/** Dar a otro miembro (si el artículo es transferible y quien lo recibe puede tener más). */
export async function transferInventoryItem(
  pool: Pool,
  communityId: string,
  input: { fromUserId: string; toUserId: string; itemId: string; quantity: number; note: string },
): Promise<InventoryChangeResult> {
  type Reason = Exclude<InventoryChangeResult, { ok: true }>['reason'];
  if (input.fromUserId === input.toUserId) return { ok: false, reason: 'same_user' };
  try {
    return await withTransaction(pool, async (client): Promise<InventoryChangeResult> => {
      const item = await lockItem(client, communityId, input.itemId);
      if (!item) throw new Abort<Reason>('not_found');
      if (!item.transferable) throw new Abort<Reason>('not_transferable');
      // Bloquear en orden fijo (por id de usuario) para que dos transferencias cruzadas no se esperen.
      const [first, second] = [input.fromUserId, input.toUserId].sort();
      const owned: Record<string, number> = {};
      owned[first!] = await ownedQuantity(client, communityId, first!, item.id);
      owned[second!] = await ownedQuantity(client, communityId, second!, item.id);
      if ((owned[input.fromUserId] ?? 0) < input.quantity) throw new Abort<Reason>('not_enough');
      if ((owned[input.toUserId] ?? 0) + input.quantity > holdLimit(item)) throw new Abort<Reason>('limit');
      const left = await removeFromInventory(client, communityId, input.fromUserId, item.id, input.quantity);
      await addToInventory(client, communityId, input.toUserId, item.id, input.quantity);
      await logMovement(client, communityId, {
        userId: input.fromUserId,
        item,
        quantity: -input.quantity,
        kind: 'envio',
        otherUserId: input.toUserId,
        note: input.note,
        by: input.fromUserId,
      });
      await logMovement(client, communityId, {
        userId: input.toUserId,
        item,
        quantity: input.quantity,
        kind: 'recibo',
        otherUserId: input.fromUserId,
        note: input.note,
        by: input.fromUserId,
      });
      return { ok: true, quantity: left, itemName: item.name };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as Reason };
    if (pgCode(error) === FOREIGN_KEY_VIOLATION) return { ok: false, reason: 'not_member' };
    throw error;
  }
}

/** Usar un artículo gastable: se gasta uno y queda registrado. */
export async function useInventoryItem(pool: Pool, communityId: string, input: { userId: string; itemId: string; note: string }): Promise<InventoryChangeResult> {
  type Reason = Exclude<InventoryChangeResult, { ok: true }>['reason'];
  try {
    return await withTransaction(pool, async (client): Promise<InventoryChangeResult> => {
      const item = await lockItem(client, communityId, input.itemId);
      if (!item) throw new Abort<Reason>('not_found');
      if (!item.consumable) throw new Abort<Reason>('not_consumable');
      const owned = await ownedQuantity(client, communityId, input.userId, item.id);
      if (owned < 1) throw new Abort<Reason>('not_enough');
      const left = await removeFromInventory(client, communityId, input.userId, item.id, 1);
      await logMovement(client, communityId, { userId: input.userId, item, quantity: -1, kind: 'uso', note: input.note, by: input.userId });
      return { ok: true, quantity: left };
    });
  } catch (error) {
    if (error instanceof Abort) return { ok: false, reason: error.reason as Reason };
    throw error;
  }
}

export interface InventoryMovement {
  id: string;
  userId: string | null;
  userName: string | null;
  itemId: string | null;
  itemName: string;
  quantity: number;
  kind: 'compra' | 'entrega' | 'retirada' | 'envio' | 'recibo' | 'uso';
  otherUserId: string | null;
  otherUserName: string | null;
  note: string;
  createdByName: string | null;
  createdAt: Date;
}

export async function listInventoryMovements(
  db: Queryable,
  communityId: string,
  options: { userId?: string; limit: number; offset: number },
): Promise<InventoryMovement[]> {
  const result = await db.query<InventoryMovement>(
    `SELECT m.id, m.user_id AS "userId", u.display_name AS "userName", m.item_id AS "itemId", m.item_name AS "itemName", m.quantity,
            m.kind, m.other_user_id AS "otherUserId", o.display_name AS "otherUserName", m.note, c.display_name AS "createdByName",
            m.created_at AS "createdAt"
       FROM inventory_movements m
       LEFT JOIN users u ON u.id = m.user_id LEFT JOIN users o ON o.id = m.other_user_id LEFT JOIN users c ON c.id = m.created_by
      WHERE m.community_id = $1 AND ($2::uuid IS NULL OR m.user_id = $2)
      ORDER BY m.created_at DESC, m.id DESC LIMIT $3 OFFSET $4`,
    [communityId, options.userId ?? null, options.limit, options.offset],
  );
  return result.rows;
}

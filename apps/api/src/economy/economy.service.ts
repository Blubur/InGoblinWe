import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  adjustPoints,
  buyShopItem,
  createShopItem,
  deleteShopItem,
  findMemberProfile,
  getEconomySettings,
  getPointsBalance,
  grantInventoryItem,
  listInventory,
  listInventoryMovements,
  listMemberStandings,
  listPointsLedger,
  listShopItems,
  notifyInventory,
  rankFor,
  saveEconomySettings,
  standingValue,
  transferInventoryItem,
  updateShopItem,
  useInventoryItem,
  type EconomySettings,
  type EconomySettingsInput,
  type InventoryChangeResult,
  type Pool,
  type ShopItemInput,
} from '@goblins/database';
import { hasCommunityPermission, requireCanParticipate, type Viewer } from '../forum/viewer';
import { LIMITS, RateLimiter } from '../common/rate-limit';

const INVENTORY_ERRORS: Record<Exclude<InventoryChangeResult, { ok: true }>['reason'], string> = {
  not_found: 'Ese artículo no existe',
  not_enough: 'No tiene tantos',
  limit: 'No puede tener más de ese artículo',
  not_transferable: 'Ese artículo no se puede dar a otros',
  not_consumable: 'Ese artículo no se puede usar',
  not_member: 'Esa persona no es miembro de la comunidad',
  same_user: 'No te lo puedes dar a ti',
};

function inventoryFail(result: InventoryChangeResult): number {
  if (result.ok) return result.quantity;
  if (result.reason === 'not_found' || result.reason === 'not_member') throw new NotFoundException(INVENTORY_ERRORS[result.reason]);
  throw new BadRequestException(INVENTORY_ERRORS[result.reason]);
}

/**
 * Puntos, tienda e inventarios de la comunidad (documento unificado 16.1). Todo se valida aquí y
 * en la base de datos (transacciones, saldos nunca negativos, existencias y límites). Gestionar
 * (ajustes, artículos, ajustes de saldo y entregas) pide economy.manage.
 */
export class EconomyService {
  constructor(
    private readonly pool: Pool,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  private canManage(viewer: Viewer): Promise<boolean> {
    return hasCommunityPermission(this.pool, viewer, 'economy.manage');
  }

  private async requireManager(viewer: Viewer): Promise<void> {
    if (!(await this.canManage(viewer))) throw new ForbiddenException('No tienes permiso para gestionar los puntos y la tienda');
  }

  /** Activa, o quien gestiona (para prepararla antes de activarla). */
  private async requireEnabled(viewer: Viewer): Promise<EconomySettings> {
    const settings = await getEconomySettings(this.pool, viewer.communityId);
    if (!settings.enabled) throw new ForbiddenException('Los puntos y la tienda no están activos en esta comunidad');
    return settings;
  }

  /** Para cualquier miembro: ajustes, su saldo y si puede gestionarlo. */
  async info(viewer: Viewer) {
    const [settings, balance, canManage] = await Promise.all([
      getEconomySettings(this.pool, viewer.communityId),
      getPointsBalance(this.pool, viewer.communityId, viewer.userId),
      this.canManage(viewer),
    ]);
    return { settings, balance, canManage };
  }

  async saveSettings(viewer: Viewer, settings: EconomySettingsInput): Promise<EconomySettings> {
    await this.requireManager(viewer);
    const names = new Set<string>();
    const minimums = new Set<number>();
    for (const rank of settings.ranks ?? []) {
      const name = rank.nombre.trim().toLowerCase();
      if (names.has(name)) throw new BadRequestException(`El rango «${rank.nombre}» está repetido`);
      if (minimums.has(rank.minimo)) throw new BadRequestException(`Dos rangos piden el mismo mínimo (${rank.minimo})`);
      names.add(name);
      minimums.add(rank.minimo);
    }
    const forums = new Set<string>();
    for (const rule of settings.forumRules) {
      if (forums.has(rule.forumId)) throw new BadRequestException('Hay dos reglas para el mismo foro');
      forums.add(rule.forumId);
    }
    const result = await saveEconomySettings(this.pool, viewer.communityId, settings, viewer.userId);
    if (!result.ok) throw new BadRequestException('Alguno de los foros no existe');
    return result.settings;
  }

  /** Movimientos de puntos: los propios; los de otros (o todos), solo quien gestiona. */
  async ledger(viewer: Viewer, options: { userId?: string; limit: number; offset: number }) {
    const own = options.userId === viewer.userId;
    if (!own && !(await this.canManage(viewer))) {
      if (options.userId) throw new ForbiddenException('Solo ves tus propios movimientos');
      return listPointsLedger(this.pool, viewer.communityId, { ...options, userId: viewer.userId });
    }
    return listPointsLedger(this.pool, viewer.communityId, options);
  }

  async adjust(viewer: Viewer, input: { userId: string; amount: number; note: string }): Promise<{ balance: number }> {
    await this.requireManager(viewer);
    const result = await adjustPoints(this.pool, viewer.communityId, { ...input, by: viewer.userId });
    if (result.ok) return { balance: result.balance };
    if (result.reason === 'not_member') throw new NotFoundException('Esa persona no es miembro de la comunidad');
    throw new BadRequestException('No tiene tantos puntos: el saldo no puede quedar en negativo');
  }

  /**
   * Clasificación: los primeros por la medida de los rangos (ganados, saldo o mensajes), con su
   * rango. Solo si los saldos son públicos, o para quien gestiona.
   */
  async ranking(viewer: Viewer, options: { limit: number; offset: number } = { limit: 20, offset: 0 }) {
    const settings = await getEconomySettings(this.pool, viewer.communityId);
    const manager = await this.canManage(viewer);
    if (!settings.publicInventories && !manager) throw new ForbiddenException('Los saldos no son públicos en esta comunidad');
    if (!settings.enabled && !manager) throw new ForbiddenException('Los puntos no están activos en esta comunidad');
    const standings = await listMemberStandings(this.pool, viewer.communityId, { orderBy: settings.rankBasis, ...options });
    return {
      basis: settings.rankBasis,
      currency: settings.currency,
      entries: standings.map((standing, index) => {
        const value = standingValue(standing, settings.rankBasis);
        return { ...standing, position: options.offset + index + 1, value, rank: rankFor(settings.ranks, value) };
      }),
    };
  }

  /** Aviso en la campana al recibir un artículo; un fallo no deshace la entrega. */
  private async notifyItem(communityId: string, input: { userId: string; actorId: string | null; details: string }): Promise<void> {
    try {
      await notifyInventory(this.pool, communityId, input);
    } catch (error) {
      console.error('No se pudo avisar del artículo recibido', error);
    }
  }

  // ---------- Tienda ----------

  /** Artículos: los que se venden (con cuántos tiene quien mira); quien gestiona ve también los demás. */
  async items(viewer: Viewer) {
    const manager = await this.canManage(viewer);
    if (!manager) await this.requireEnabled(viewer);
    return listShopItems(this.pool, viewer.communityId, { onlyForSale: !manager, ownerId: viewer.userId });
  }

  async createItem(viewer: Viewer, input: ShopItemInput) {
    await this.requireManager(viewer);
    return createShopItem(this.pool, viewer.communityId, input);
  }

  async updateItem(viewer: Viewer, itemId: string, input: ShopItemInput) {
    await this.requireManager(viewer);
    const item = await updateShopItem(this.pool, viewer.communityId, itemId, input);
    if (!item) throw new NotFoundException('Ese artículo no existe');
    return item;
  }

  async deleteItem(viewer: Viewer, itemId: string): Promise<void> {
    await this.requireManager(viewer);
    const result = await deleteShopItem(this.pool, viewer.communityId, itemId);
    if (result === 'not_found') throw new NotFoundException('Ese artículo no existe');
    if (result === 'in_use') throw new ConflictException('Alguien tiene este artículo: retíralo de la venta en vez de borrarlo');
  }

  async buy(viewer: Viewer, itemId: string, quantity: number) {
    const settings = await this.requireEnabled(viewer);
    requireCanParticipate(viewer);
    await this.limiter.hit(`compras:${viewer.communityId}:${viewer.userId}`, LIMITS.purchases);
    const result = await buyShopItem(this.pool, viewer.communityId, { userId: viewer.userId, itemId, quantity });
    if (result.ok) return { balance: result.balance, owned: result.owned, item: result.item };
    switch (result.reason) {
      case 'not_found':
      case 'not_for_sale':
        throw new NotFoundException('Ese artículo no está a la venta');
      case 'out_of_stock':
        throw new ConflictException('No quedan tantos');
      case 'limit':
        throw new BadRequestException('No puedes tener más de este artículo');
      case 'insufficient':
        throw new BadRequestException(`No tienes ${settings.currency} suficientes`);
      case 'not_member':
        throw new ForbiddenException('No perteneces a esta comunidad');
    }
  }

  // ---------- Inventarios ----------

  /** Inventario y saldo de alguien: el propio; el de otros, si son públicos o para quien gestiona. */
  async inventory(viewer: Viewer, userId: string) {
    const settings = await getEconomySettings(this.pool, viewer.communityId);
    const manager = await this.canManage(viewer);
    if (!settings.enabled && !manager) throw new ForbiddenException('Los puntos y la tienda no están activos en esta comunidad');
    if (userId !== viewer.userId && !settings.publicInventories && !manager) {
      throw new ForbiddenException('Los inventarios no son públicos en esta comunidad');
    }
    const member = await findMemberProfile(this.pool, viewer.communityId, userId);
    if (!member) throw new NotFoundException('Esa persona no es miembro de la comunidad');
    const [items, balance] = await Promise.all([
      listInventory(this.pool, viewer.communityId, userId),
      getPointsBalance(this.pool, viewer.communityId, userId),
    ]);
    return { user: { id: member.id, displayName: member.displayName, avatarUrl: member.avatarUrl }, balance, items, mine: userId === viewer.userId };
  }

  async transfer(viewer: Viewer, input: { itemId: string; toUserId: string; quantity: number; note: string }): Promise<{ quantity: number }> {
    await this.requireEnabled(viewer);
    requireCanParticipate(viewer);
    await this.limiter.hit(`inventario:${viewer.communityId}:${viewer.userId}`, LIMITS.inventory);
    const result = await transferInventoryItem(this.pool, viewer.communityId, { ...input, fromUserId: viewer.userId });
    const quantity = inventoryFail(result);
    if (result.ok) {
      const note = input.note ? ` Nota: ${input.note}` : '';
      await this.notifyItem(viewer.communityId, {
        userId: input.toUserId,
        actorId: viewer.userId,
        details: `te ha dado ${input.quantity} × ${result.itemName ?? 'un artículo'}.${note}`,
      });
    }
    return { quantity };
  }

  async use(viewer: Viewer, input: { itemId: string; note: string }): Promise<{ quantity: number }> {
    await this.requireEnabled(viewer);
    requireCanParticipate(viewer);
    await this.limiter.hit(`inventario:${viewer.communityId}:${viewer.userId}`, LIMITS.inventory);
    const result = await useInventoryItem(this.pool, viewer.communityId, { ...input, userId: viewer.userId });
    return { quantity: inventoryFail(result) };
  }

  async grant(viewer: Viewer, input: { userId: string; itemId: string; quantity: number; note: string }): Promise<{ quantity: number }> {
    await this.requireManager(viewer);
    const result = await grantInventoryItem(this.pool, viewer.communityId, { ...input, by: viewer.userId });
    const quantity = inventoryFail(result);
    // Solo las entregas avisan (las retiradas no). Lo da «la administración», sin nombre.
    if (result.ok && input.quantity > 0) {
      const note = input.note ? ` Nota: ${input.note}` : '';
      await this.notifyItem(viewer.communityId, {
        userId: input.userId,
        actorId: null,
        details: `Has recibido ${input.quantity} × ${result.itemName ?? 'un artículo'}.${note}`,
      });
    }
    return { quantity };
  }

  /** Movimientos de inventario: los propios; los de otros (o todos), solo quien gestiona. */
  async movements(viewer: Viewer, options: { userId?: string; limit: number; offset: number }) {
    const own = options.userId === viewer.userId;
    if (!own && !(await this.canManage(viewer))) {
      if (options.userId) throw new ForbiddenException('Solo ves tus propios movimientos');
      return listInventoryMovements(this.pool, viewer.communityId, { ...options, userId: viewer.userId });
    }
    return listInventoryMovements(this.pool, viewer.communityId, options);
  }
}

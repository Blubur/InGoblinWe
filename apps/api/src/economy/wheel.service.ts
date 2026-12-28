import { randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  fillWheel,
  getEconomySettings,
  getWheel,
  listShopItems,
  listWheelSpins,
  nextWheelSpin,
  saveWheel,
  spinWheel,
  type Pool,
  type WheelSlotInput,
} from '@goblins/database';
import { hasCommunityPermission, requireCanParticipate, type Viewer } from '../forum/viewer';
import { WHEEL_EXAMPLE } from './wheel-example';

const RECENT_SPINS = 20;

/**
 * Ruleta del día: un giro cada 24 horas por persona y el artículo va directo a su inventario. El
 * azar y el límite están aquí y en la base de datos: el navegador solo dibuja la rueda. Necesita los
 * inventarios activos (Puntos y tienda). Prepararla pide economy.manage.
 */
export class WheelService {
  constructor(
    private readonly pool: Pool,
    /** Un entero entre 0 y total - 1 (se cambia en las pruebas). */
    private readonly pick: (total: number) => number = (total) => randomInt(total),
  ) {}

  private async requireManager(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'economy.manage'))) {
      throw new ForbiddenException('No tienes permiso para gestionar la ruleta');
    }
  }

  private async economyEnabled(viewer: Viewer): Promise<boolean> {
    return (await getEconomySettings(this.pool, viewer.communityId)).enabled;
  }

  /** Para cualquier miembro: si se puede jugar, las casillas, cuándo le toca y los últimos giros de todos. */
  async info(viewer: Viewer) {
    const [wheel, economy, canManage] = await Promise.all([
      getWheel(this.pool, viewer.communityId),
      this.economyEnabled(viewer),
      hasCommunityPermission(this.pool, viewer, 'economy.manage'),
    ]);
    const active = wheel.enabled && economy && wheel.slots.length >= 2;
    if (!active && !canManage) return { active, enabled: wheel.enabled, slots: [], nextSpinAt: null, spins: [] };
    const [nextSpinAt, spins] = await Promise.all([
      nextWheelSpin(this.pool, viewer.communityId, viewer.userId),
      listWheelSpins(this.pool, viewer.communityId, RECENT_SPINS),
    ]);
    return { active, enabled: wheel.enabled, slots: wheel.slots, nextSpinAt, spins };
  }

  async spin(viewer: Viewer) {
    requireCanParticipate(viewer);
    if (!(await this.economyEnabled(viewer))) throw new ForbiddenException('La ruleta no está activa en esta comunidad');
    const result = await spinWheel(this.pool, viewer.communityId, viewer.userId, this.pick);
    if (result.ok) return { index: result.index, slot: result.slot, nextSpinAt: result.nextSpinAt };
    if (result.reason === 'too_soon') throw new ConflictException('Ya has girado en las últimas 24 horas');
    if (result.reason === 'not_member') throw new NotFoundException('No eres miembro de esta comunidad');
    throw new ForbiddenException('La ruleta no está activa en esta comunidad');
  }

  async save(viewer: Viewer, input: { enabled: boolean; slots: WheelSlotInput[] }) {
    await this.requireManager(viewer);
    if (input.enabled && input.slots.length < 2) throw new BadRequestException('Pon al menos dos casillas para activar la ruleta');
    const items = await listShopItems(this.pool, viewer.communityId, { onlyForSale: false, ownerId: viewer.userId });
    const used = new Set(input.slots.map((slot) => slot.itemId));
    const unique = items.find((item) => used.has(item.id) && !item.stackable);
    // Quien ya tuviera uno acabaría con dos.
    if (unique) throw new BadRequestException(`«${unique.name}» no es apilable: márcalo como apilable en Artículos para ponerlo en la ruleta`);
    if ((await saveWheel(this.pool, viewer.communityId, input, viewer.userId)) === 'invalid_item') {
      throw new NotFoundException('Alguno de los artículos ya no existe');
    }
    return this.info(viewer);
  }

  /** Crea los 24 objetos de ejemplo y llena con ellos una ruleta vacía (sin activarla). */
  async fillExample(viewer: Viewer) {
    await this.requireManager(viewer);
    if (!(await fillWheel(this.pool, viewer.communityId, WHEEL_EXAMPLE, viewer.userId))) {
      throw new ConflictException('La ruleta ya tiene casillas');
    }
    return this.info(viewer);
  }
}

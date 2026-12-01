import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getDiceSettings, listDiceLog, saveDiceSettings, type DiceSettings, type Pool } from '@goblins/database';
import { describeRoll, type RollResult } from './dice';
import { hasCommunityPermission, type Viewer } from './viewer';

/** Ajustes de los dados y lo que necesita el editor para ofrecerlos. */
export interface DiceInfo extends DiceSettings {
  /** Si quien mira puede gestionarlos (dice.manage). */
  canManage: boolean;
}

/**
 * Sistema de dados de la comunidad (documento unificado 16.1): ajustes (activos, límites y dados
 * propios) y el registro de tiradas. Las tiradas se hacen al publicar (ForumService).
 */
export class DiceService {
  constructor(private readonly pool: Pool) {}

  private async requireManager(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'dice.manage'))) {
      throw new ForbiddenException('No tienes permiso para gestionar los dados');
    }
  }

  /** Para cualquier miembro: si están activos, los límites y los dados propios. */
  async info(viewer: Viewer): Promise<DiceInfo> {
    const [settings, canManage] = await Promise.all([
      getDiceSettings(this.pool, viewer.communityId),
      hasCommunityPermission(this.pool, viewer, 'dice.manage'),
    ]);
    return { ...settings, canManage };
  }

  async save(viewer: Viewer, settings: DiceSettings): Promise<DiceInfo> {
    await this.requireManager(viewer);
    const names = new Set<string>();
    for (const die of settings.customDice) {
      if (names.has(die.nombre)) throw new BadRequestException(`Hay dos dados llamados «${die.nombre}»`);
      names.add(die.nombre);
    }
    return { ...(await saveDiceSettings(this.pool, viewer.communityId, settings, viewer.userId)), canManage: true };
  }

  /** Registro de tiradas (dice.manage): las más recientes primero, opcionalmente de una persona. */
  async log(viewer: Viewer, options: { userId?: string; limit: number; offset: number }) {
    await this.requireManager(viewer);
    const rolls = await listDiceLog(this.pool, viewer.communityId, options);
    return rolls.map((roll) => ({ ...roll, detail: describeRoll(roll.result as RollResult) }));
  }
}

import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  listPlatformAuditLog,
  listUsers,
  logPlatformAction,
  platformStats,
  setCanCreateCommunities,
  setUserStatus,
  type Pool,
  type PlatformAuditEntry,
  type PlatformStats,
  type UserStatus,
  type UserSummary,
} from '@goblins/database';

/** Gestión de cuentas y estadísticas desde el panel del propietario. */
export class PlatformService {
  constructor(private readonly pool: Pool) {}

  listUsers(): Promise<UserSummary[]> {
    return listUsers(this.pool);
  }

  stats(): Promise<PlatformStats> {
    return platformStats(this.pool);
  }

  auditLog(options: { before?: string; limit?: number } = {}): Promise<PlatformAuditEntry[]> {
    return listPlatformAuditLog(this.pool, options);
  }

  /**
   * Activa o retira el permiso de crear comunidades. Retirarlo no toca las que la
   * cuenta ya administra; solo impide crear nuevas. Surte efecto en la siguiente
   * petición, porque el permiso se lee de la base de datos en cada una.
   */
  async setCanCreateCommunities(id: string, enabled: boolean, actorUserId: string): Promise<UserSummary> {
    if (!(await setCanCreateCommunities(this.pool, id, enabled))) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'account.can_create_communities',
      targetType: 'user',
      targetId: id,
      detail: { canCreateCommunities: enabled },
    });
    return this.findSummary(id);
  }

  /**
   * Suspende o reactiva una cuenta global. Una cuenta suspendida no puede iniciar sesión
   * (ni seguir con la que ya tuviera abierta) en ninguna comunidad. Nunca se puede suspender
   * al propietario de la plataforma.
   */
  async setStatus(id: string, status: UserStatus, actorUserId: string): Promise<UserSummary> {
    if (id === actorUserId && status === 'disabled') {
      throw new BadRequestException('No puedes suspender tu propia cuenta');
    }
    if (!(await setUserStatus(this.pool, id, status))) {
      throw new NotFoundException('Cuenta no encontrada, o es la del propietario');
    }
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'account.status',
      targetType: 'user',
      targetId: id,
      detail: { status },
    });
    return this.findSummary(id);
  }

  private async findSummary(id: string): Promise<UserSummary> {
    const user = (await listUsers(this.pool)).find((u) => u.id === id);
    if (!user) throw new NotFoundException('Cuenta no encontrada');
    return user;
  }
}

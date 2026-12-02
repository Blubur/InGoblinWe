import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  getPlatformBanner,
  getPlatformMaintenance,
  listAccountMemberships,
  listPlatformAuditLog,
  listUsers,
  logPlatformAction,
  mostActiveCommunities,
  platformGrowth,
  platformStats,
  promoteToPlatformOwner,
  setCanCreateCommunities,
  setPlatformBanner,
  setPlatformMaintenance,
  setUserStatus,
  type AccountMembership,
  type ActiveCommunity,
  type GrowthWeek,
  type Pool,
  type PlatformAuditEntry,
  type PlatformBanner,
  type PlatformMaintenance,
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

  growth(weeks?: number): Promise<GrowthWeek[]> {
    return platformGrowth(this.pool, weeks);
  }

  activeCommunities(options?: { days?: number; limit?: number }): Promise<ActiveCommunity[]> {
    return mostActiveCommunities(this.pool, options);
  }

  banner(): Promise<PlatformBanner> {
    return getPlatformBanner(this.pool);
  }

  async setBanner(banner: PlatformBanner, actorUserId: string): Promise<PlatformBanner> {
    await setPlatformBanner(this.pool, banner);
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'platform.banner',
      targetType: 'platform',
      detail: { message: banner.message, enabled: banner.enabled },
    });
    return banner;
  }

  maintenance(): Promise<PlatformMaintenance> {
    return getPlatformMaintenance(this.pool);
  }

  async setMaintenance(maintenance: PlatformMaintenance, actorUserId: string): Promise<PlatformMaintenance> {
    await setPlatformMaintenance(this.pool, maintenance);
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'platform.maintenance',
      targetType: 'platform',
      detail: { message: maintenance.message, enabled: maintenance.enabled },
    });
    return maintenance;
  }

  auditLog(options: { before?: string; limit?: number } = {}): Promise<PlatformAuditEntry[]> {
    return listPlatformAuditLog(this.pool, options);
  }

  /** Ficha de una cuenta: sus datos de siempre más las comunidades de las que es miembro. */
  async accountDetail(id: string): Promise<{ user: UserSummary; memberships: AccountMembership[] }> {
    const user = await this.findSummary(id);
    const memberships = await listAccountMemberships(this.pool, id);
    return { user, memberships };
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

  /**
   * Nombra propietaria a otra cuenta. No se puede deshacer desde aquí (a propósito: evita
   * dejar la plataforma sin nadie que pueda recuperarla si alguien se equivoca de cuenta).
   */
  async promoteToOwner(id: string, actorUserId: string): Promise<UserSummary> {
    if (!(await promoteToPlatformOwner(this.pool, id))) {
      throw new NotFoundException('Cuenta no encontrada');
    }
    await logPlatformAction(this.pool, { actorUserId, action: 'account.promote_owner', targetType: 'user', targetId: id });
    return this.findSummary(id);
  }

  private async findSummary(id: string): Promise<UserSummary> {
    const user = (await listUsers(this.pool)).find((u) => u.id === id);
    if (!user) throw new NotFoundException('Cuenta no encontrada');
    return user;
  }
}

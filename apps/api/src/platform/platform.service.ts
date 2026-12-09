import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  addBlock,
  backupLines,
  changeEmail,
  deleteAllUserSessions,
  listBlocks,
  loginFailureSummary,
  removeBlock,
  disableTwoFactor,
  getTwoFactor,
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
  type BlockEntry,
  type BlockKind,
  type LoginFailureSummary,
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
import { BlockMatcher, normalizeBlockValue } from '../auth/blocklist';

/** Lo que el panel necesita para enviar enlaces de restablecimiento (AuthService lo cumple). */
export interface PasswordResetSender {
  sendPasswordResetFor(userId: string, origin: { host: string | undefined }, requestedBy: string): Promise<'sent' | 'unavailable' | 'not_found'>;
  /** Aviso a la dirección antigua cuando se cambia el correo de una cuenta desde el panel. */
  sendEmailChangedNotice?(input: { oldEmail: string; displayName: string; newEmail: string }): Promise<boolean>;
}

/** La caché de la lista negra, para que los cambios surtan efecto al momento (Blocklist la cumple). */
export interface BlocklistCache {
  invalidate(): void;
}

/** Gestión de cuentas y estadísticas desde el panel del propietario. */
export class PlatformService {
  constructor(
    private readonly pool: Pool,
    private readonly resets?: PasswordResetSender,
    private readonly blocklist?: BlocklistCache,
  ) {}

  // ---------- Lista negra ----------

  listBlocks(): Promise<BlockEntry[]> {
    return listBlocks(this.pool);
  }

  /**
   * Añade una IP, un rango, un correo o un dominio a la lista negra (o renueva la entrada si ya
   * estaba). Las cuentas propietarias no se ven afectadas. No deja bloquear la IP desde la que se
   * hace la petición: casi siempre es un error, o señal de que la IP real no llega (todas las
   * peticiones vendrían con la del proxy y se bloquearía a todo el mundo). Queda en el registro.
   */
  async addBlock(
    input: { kind: BlockKind; value: string; reason: string; expiresInDays: number | null },
    actorUserId: string,
    requesterIp?: string,
  ): Promise<BlockEntry> {
    const value = normalizeBlockValue(input.kind, input.value);
    if (!value) {
      throw new BadRequestException(
        input.kind === 'ip'
          ? 'Escribe una IP («203.0.113.7») o un rango («203.0.113.0/24», como mucho /8 en IPv4 y /16 en IPv6)'
          : 'Escribe un correo («nombre@dominio.com») o un dominio entero («@dominio.com»)',
      );
    }
    if (input.kind === 'ip' && new BlockMatcher([{ kind: 'ip', value }]).ipBlocked(requesterIp)) {
      throw new BadRequestException(
        'Esa IP (o ese rango) incluye la tuya de ahora mismo. Si en «Inicios de sesión fallidos» casi todo viene de la misma IP, seguramente es la del proxy: revisa PROXY_SHARED_SECRET en la web y en la API',
      );
    }
    const entry = await addBlock(this.pool, { ...input, value, createdBy: actorUserId });
    this.blocklist?.invalidate();
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'platform.block_add',
      targetType: 'blocklist',
      targetId: entry.id,
      detail: { kind: entry.kind, value: entry.value, expiresInDays: input.expiresInDays },
    });
    return entry;
  }

  async removeBlock(id: string, actorUserId: string): Promise<void> {
    const removed = await removeBlock(this.pool, id);
    if (!removed) throw new NotFoundException('Esa entrada ya no está en la lista');
    this.blocklist?.invalidate();
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'platform.block_remove',
      targetType: 'blocklist',
      targetId: id,
      detail: { kind: removed.kind, value: removed.value },
    });
  }

  /** Inicios de sesión fallidos de las últimas `hours` horas. */
  loginFailures(hours: number): Promise<LoginFailureSummary> {
    return loginFailureSummary(this.pool, hours);
  }

  /**
   * Cambia el correo de otra cuenta (la propia, desde Mi cuenta). El correo nuevo queda sin
   * confirmar, y a la dirección antigua le llega un aviso si se pueden enviar correos. No mira la
   * lista negra: el propietario sabe lo que hace. Queda en el registro.
   */
  async changeEmail(id: string, email: string, actorUserId: string): Promise<{ user: UserSummary; noticeSent: boolean }> {
    if (id === actorUserId) throw new BadRequestException('El tuyo cámbialo desde Mi cuenta');
    const user = await this.findSummary(id);
    if (user.email === email) throw new BadRequestException('Ese ya es su correo');
    if (!(await changeEmail(this.pool, id, email))) throw new ConflictException('Ese correo ya lo usa otra cuenta');
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'account.email',
      targetType: 'user',
      targetId: id,
      detail: { from: user.email, to: email },
    });
    let noticeSent = false;
    if (this.resets?.sendEmailChangedNotice) {
      noticeSent = await this.resets
        .sendEmailChangedNotice({ oldEmail: user.email, displayName: user.displayName, newEmail: email })
        .catch(() => false);
    }
    return { user: await this.findSummary(id), noticeSent };
  }

  /**
   * Envía a una cuenta un enlace para restablecer su contraseña y, si se pide, cierra todas sus
   * sesiones (quien tuviera la contraseña ya no sigue dentro). Queda en el registro.
   */
  async sendPasswordReset(
    id: string,
    options: { closeSessions: boolean; host: string | undefined },
    actorUserId: string,
  ): Promise<{ status: 'sent'; sessionsClosed: number }> {
    if (!this.resets) throw new BadRequestException('No se pueden enviar enlaces desde aquí');
    const user = await this.findSummary(id);
    if (user.status !== 'active') throw new BadRequestException('La cuenta está suspendida: reactívala antes de enviarle el enlace');
    const status = await this.resets.sendPasswordResetFor(id, { host: options.host }, actorUserId);
    if (status === 'not_found') throw new NotFoundException('Cuenta no encontrada');
    if (status === 'unavailable') {
      throw new BadRequestException('No se pudo enviar el correo: revisa que el envío de correos (Resend) esté configurado');
    }
    const sessionsClosed = options.closeSessions ? await deleteAllUserSessions(this.pool, id) : 0;
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'account.password_reset',
      targetType: 'user',
      targetId: id,
      detail: { email: user.email, closeSessions: options.closeSessions, sessionsClosed },
    });
    return { status: 'sent', sessionsClosed };
  }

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

  /**
   * Copia de seguridad de toda la plataforma (líneas JSON, ver packages/database/src/backup.ts).
   * Queda anotada en el registro antes de empezar.
   */
  async backup(actorUserId: string, now: Date = new Date()): Promise<{ fileName: string; lines: AsyncGenerator<string> }> {
    await logPlatformAction(this.pool, { actorUserId, action: 'platform.backup', targetType: 'platform' });
    const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    return { fileName: `goblins-copia-${stamp}.jsonl.gz`, lines: backupLines(this.pool, now) };
  }

  auditLog(options: { before?: string; limit?: number } = {}): Promise<PlatformAuditEntry[]> {
    return listPlatformAuditLog(this.pool, options);
  }

  /** Ficha de una cuenta: sus datos de siempre más las comunidades de las que es miembro. */
  async accountDetail(id: string): Promise<{ user: UserSummary; memberships: AccountMembership[]; twoFactorEnabled: boolean }> {
    const user = await this.findSummary(id);
    const memberships = await listAccountMemberships(this.pool, id);
    const twoFactor = await getTwoFactor(this.pool, id);
    return { user, memberships, twoFactorEnabled: Boolean(twoFactor?.enabledAt) };
  }

  /**
   * Quita la verificación en dos pasos de una cuenta que ha perdido el móvil y los códigos de
   * recuperación. La propia no: esa se quita desde Mi cuenta (con un código). Queda en el registro.
   */
  async resetTwoFactor(id: string, actorUserId: string): Promise<void> {
    if (id === actorUserId) throw new BadRequestException('La tuya quítala desde Mi cuenta');
    const user = await this.findSummary(id);
    if (!(await disableTwoFactor(this.pool, id))) throw new BadRequestException('Esa cuenta no tiene la verificación en dos pasos');
    await logPlatformAction(this.pool, {
      actorUserId,
      action: 'account.two_factor_reset',
      targetType: 'user',
      targetId: id,
      detail: { email: user.email },
    });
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

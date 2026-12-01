import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  closeReport,
  countOpenReportsByForum,
  countOpenReportsOnPost,
  createReport,
  createSanction,
  findConversation,
  findMemberProfile,
  findMembershipRole,
  findPostBody,
  findPostContext,
  findPostHiddenAt,
  findPrivateMessageForReport,
  findReport,
  findTopic,
  getModerationSettings,
  listModerationLog,
  listModeratorCandidateIds,
  listReports,
  listSanctions,
  loadResolver,
  logModeration,
  notifyReport,
  notifySanction,
  revokeSanction,
  saveModerationSettings,
  setPostHidden,
  type AccessResolver,
  type ModerationSettings,
  type ModerationSettingsInput,
  type NewReport,
  type Pool,
  type Report,
  type ReportStatus,
  type SanctionKind,
} from '@goblins/database';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import { htmlToText } from '../forum/post-html';
import { hasCommunityPermission, requireCanParticipate, requireEntry, resolverFor, sanctionUntil, type Viewer } from '../forum/viewer';

/** Quién modera qué: quien gestiona la moderación, todo; un moderador de foro, sus foros. */
interface ModeratorScope {
  manager: boolean;
  resolver: AccessResolver;
}

function canHandle(viewer: Viewer, scope: ModeratorScope, forumId: string | null): boolean {
  if (scope.manager || viewer.isAdmin) return true;
  return forumId !== null && scope.resolver.can('forum.delete', { forumId });
}

/** Texto plano corto de un HTML, para el fragmento de un reporte. */
function excerptOf(html: string): string {
  return htmlToText(html).replace(/\s+/g, ' ').trim().slice(0, 300);
}

const TARGET_LABEL: Record<NonNullable<NewReport['targetKind']>, string> = {
  mensaje: 'un mensaje',
  perfil: 'un perfil',
  privado: 'un mensaje privado',
};

/**
 * Moderación de la comunidad (documento unificado §10 y 20.1): reportes de mensajes, perfiles y
 * mensajes privados, sanciones (silencio, expulsión y advertencia), mensajes ocultos, filtro de
 * palabras, motivos de reporte, avisos y el historial de acciones.
 * - Reportar: cualquier miembro que pueda ver lo reportado (no lo suyo). Un mensaje privado solo
 *   lo reporta quien participa en la conversación; el reporte lleva un fragmento del mensaje.
 * - Atender reportes: quien gestiona la moderación (moderation.manage) o los moderadores del foro
 *   del mensaje (forum.delete allí). Los de perfiles y privados, solo quien gestiona.
 * - Ocultar y mostrar mensajes: los moderadores de su foro. Con N reportes abiertos (ajuste), el
 *   mensaje se oculta solo; descartar el último reporte abierto lo vuelve a mostrar.
 * - Sanciones, ajustes e historial: moderation.manage.
 */
export class ModerationService {
  constructor(
    private readonly pool: Pool,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  private async scope(viewer: Viewer): Promise<ModeratorScope> {
    const [manager, resolver] = await Promise.all([hasCommunityPermission(this.pool, viewer, 'moderation.manage'), resolverFor(this.pool, viewer)]);
    return { manager, resolver };
  }

  private async requireManager(viewer: Viewer): Promise<void> {
    if (!(await hasCommunityPermission(this.pool, viewer, 'moderation.manage'))) {
      throw new ForbiddenException('No tienes permiso para gestionar la moderación');
    }
  }

  /** Para el menú: si modera algo, si lo gestiona y cuántos reportes abiertos le tocan. */
  async summary(viewer: Viewer): Promise<{ canModerate: boolean; canManage: boolean; openReports: number }> {
    const scope = await this.scope(viewer);
    const counts = await countOpenReportsByForum(this.pool, viewer.communityId);
    let open = 0;
    for (const [forumId, count] of counts) if (canHandle(viewer, scope, forumId)) open += count;
    const moderatesSomething = scope.manager || viewer.isAdmin || scope.resolver.canAnywhere('forum.delete');
    return { canModerate: moderatesSomething, canManage: scope.manager || viewer.isAdmin, openReports: open };
  }

  /** Motivos de reporte (para el formulario) y, para quien gestiona, el filtro de palabras. */
  async settings(viewer: Viewer): Promise<ModerationSettings | Pick<ModerationSettings, 'reportReasons'>> {
    const settings = await getModerationSettings(this.pool, viewer.communityId);
    if (await hasCommunityPermission(this.pool, viewer, 'moderation.manage')) return settings;
    return { reportReasons: settings.reportReasons };
  }

  async saveSettings(viewer: Viewer, settings: ModerationSettingsInput): Promise<ModerationSettings> {
    await this.requireManager(viewer);
    const keys = new Set<string>();
    for (const reason of settings.reportReasons) {
      if (keys.has(reason.clave)) throw new BadRequestException(`El motivo «${reason.clave}» está repetido`);
      keys.add(reason.clave);
    }
    const words = new Set<string>();
    for (const entry of settings.wordFilter) {
      const word = entry.palabra.trim().toLowerCase();
      if (words.has(word)) throw new BadRequestException(`La palabra «${entry.palabra}» está repetida en el filtro`);
      words.add(word);
    }
    const saved = await saveModerationSettings(this.pool, viewer.communityId, settings, viewer.userId);
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: 'ajustes',
      details: [
        `${saved.reportReasons.length} motivos de reporte`,
        `${saved.wordFilter.length} palabras en el filtro`,
        saved.autoHideThreshold === null ? 'sin ocultar automático' : `ocultar con ${saved.autoHideThreshold} reportes`,
        saved.notifyModerators ? 'con avisos a moderadores' : 'sin avisos a moderadores',
      ].join(', '),
    });
    return saved;
  }

  // ---------- Reportes ----------

  /** Reportar un mensaje que se puede ver (no uno propio). */
  async report(viewer: Viewer, postId: string, input: { reason: string; comment: string }): Promise<{ id: string }> {
    requireCanParticipate(viewer);
    const context = await findPostContext(this.pool, viewer.communityId, postId);
    if (!context || context.isDeleted) throw new NotFoundException('El mensaje no existe');
    const topic = await findTopic(this.pool, viewer.communityId, context.topicId);
    if (!topic) throw new NotFoundException('El mensaje no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El mensaje no existe');
    if (context.authorId === viewer.userId) throw new BadRequestException('No puedes reportar tus propios mensajes');
    const settings = await this.checkReason(viewer, input.reason);
    const body = await findPostBody(this.pool, viewer.communityId, postId);
    const result = await createReport(this.pool, viewer.communityId, {
      postId,
      topicId: topic.id,
      forumId: topic.forumId,
      reportedUserId: context.authorId,
      reporterId: viewer.userId,
      reason: input.reason,
      comment: input.comment,
      excerpt: excerptOf(body ?? ''),
    });
    if (!result.ok) throw new ConflictException('Ya has reportado este mensaje: los moderadores lo están revisando');
    // Lo que viene después no debe tumbar el reporte (ya está guardado).
    await this.quietly(async () => {
      if (settings.autoHideThreshold !== null && (await countOpenReportsOnPost(this.pool, viewer.communityId, postId)) >= settings.autoHideThreshold) {
        if (await setPostHidden(this.pool, viewer.communityId, postId, true)) {
          await logModeration(this.pool, viewer.communityId, {
            actorId: null,
            action: 'ocultar_mensaje',
            targetUserId: context.authorId,
            topicId: topic.id,
            postId,
            details: `«${topic.title}» · automático: ${settings.autoHideThreshold} reportes`,
          });
        }
      }
    });
    await this.notifyModerators(viewer, settings, result.id, topic.forumId, 'mensaje', `«${topic.title}»`);
    return { id: result.id };
  }

  /** Reportar el perfil de un miembro (no el propio). Lo atiende quien gestiona la moderación. */
  async reportProfile(viewer: Viewer, userId: string, input: { reason: string; comment: string }): Promise<{ id: string }> {
    requireCanParticipate(viewer);
    if (userId === viewer.userId) throw new BadRequestException('No puedes reportar tu propio perfil');
    const profile = await findMemberProfile(this.pool, viewer.communityId, userId);
    if (!profile) throw new NotFoundException('Esa persona no es miembro de la comunidad');
    const settings = await this.checkReason(viewer, input.reason);
    const excerpt = [profile.displayName, excerptOf(profile.bio), excerptOf(profile.signature)].filter(Boolean).join(' · ').slice(0, 300);
    const result = await createReport(this.pool, viewer.communityId, {
      targetKind: 'perfil',
      postId: null,
      topicId: null,
      forumId: null,
      reportedUserId: userId,
      reporterId: viewer.userId,
      reason: input.reason,
      comment: input.comment,
      excerpt,
    });
    if (!result.ok) throw new ConflictException('Ya has reportado este perfil: los moderadores lo están revisando');
    await this.notifyModerators(viewer, settings, result.id, null, 'perfil', profile.displayName);
    return { id: result.id };
  }

  /**
   * Reportar un mensaje privado de una conversación en la que se participa (no uno propio). Los
   * moderadores no pueden leer la conversación: el reporte guarda un fragmento del mensaje.
   */
  async reportPrivateMessage(viewer: Viewer, messageId: string, input: { reason: string; comment: string }): Promise<{ id: string }> {
    requireCanParticipate(viewer);
    const message = await findPrivateMessageForReport(this.pool, viewer.communityId, messageId);
    if (!message || !(await findConversation(this.pool, viewer.communityId, message.conversationId, viewer.userId))) {
      throw new NotFoundException('El mensaje no existe');
    }
    if (message.authorId === viewer.userId) throw new BadRequestException('No puedes reportar tus propios mensajes');
    const settings = await this.checkReason(viewer, input.reason);
    const result = await createReport(this.pool, viewer.communityId, {
      targetKind: 'privado',
      postId: null,
      topicId: null,
      forumId: null,
      conversationId: message.conversationId,
      messageId,
      reportedUserId: message.authorId,
      reporterId: viewer.userId,
      reason: input.reason,
      comment: input.comment,
      excerpt: excerptOf(message.body),
    });
    if (!result.ok) throw new ConflictException('Ya has reportado este mensaje: los moderadores lo están revisando');
    await this.notifyModerators(viewer, settings, result.id, null, 'privado', '');
    return { id: result.id };
  }

  /** Comprueba el motivo y el límite de reportes; devuelve los ajustes. */
  private async checkReason(viewer: Viewer, reason: string): Promise<ModerationSettings> {
    const settings = await getModerationSettings(this.pool, viewer.communityId);
    if (!settings.reportReasons.some((candidate) => candidate.clave === reason)) throw new BadRequestException('Elige un motivo de la lista');
    await this.limiter.hit(`reportes:${viewer.communityId}:${viewer.userId}`, LIMITS.reports);
    return settings;
  }

  /** Ejecuta algo secundario sin que un fallo afecte a la acción principal. */
  private async quietly(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      console.error('[moderación]', error);
    }
  }

  /**
   * Avisa en la campana a quien puede atender un reporte nuevo (si el ajuste está activo): los
   * administradores, quien gestiona la moderación y, en los mensajes del foro, sus moderadores.
   */
  private async notifyModerators(
    viewer: Viewer,
    settings: ModerationSettings,
    reportId: string,
    forumId: string | null,
    kind: keyof typeof TARGET_LABEL,
    what: string,
  ): Promise<void> {
    if (!settings.notifyModerators) return;
    await this.quietly(async () => {
      const candidates = (await listModeratorCandidateIds(this.pool, viewer.communityId)).filter((id) => id !== viewer.userId);
      const recipients: string[] = [];
      for (const userId of candidates) {
        const role = await findMembershipRole(this.pool, viewer.communityId, userId);
        if (role === null) continue;
        const isAdmin = role === 'admin';
        const resolver = await loadResolver(this.pool, viewer.communityId, userId, isAdmin);
        const scope: ModeratorScope = { manager: resolver.can('moderation.manage'), resolver };
        if (canHandle({ communityId: viewer.communityId, userId, isAdmin }, scope, forumId)) recipients.push(userId);
      }
      const details = `Nuevo reporte sobre ${TARGET_LABEL[kind]}${what ? `: ${what}` : ''}`;
      await notifyReport(this.pool, viewer.communityId, { reportId, actorId: null, details, userIds: recipients });
    });
  }

  // ---------- Mensajes ocultos ----------

  /** Ocultar (o volver a mostrar) un mensaje del foro: los moderadores de ese foro. */
  async setHidden(viewer: Viewer, postId: string, hidden: boolean): Promise<{ hidden: boolean }> {
    const context = await findPostContext(this.pool, viewer.communityId, postId);
    if (!context || context.isDeleted) throw new NotFoundException('El mensaje no existe');
    const topic = await findTopic(this.pool, viewer.communityId, context.topicId);
    if (!topic) throw new NotFoundException('El mensaje no existe');
    const scope = await this.scope(viewer);
    requireEntry(scope.resolver.topicAccess(topic), 'El mensaje no existe');
    if (!canHandle(viewer, scope, topic.forumId)) throw new ForbiddenException('No moderas el foro de ese mensaje');
    if (!(await setPostHidden(this.pool, viewer.communityId, postId, hidden))) {
      throw new ConflictException(hidden ? 'El mensaje ya estaba oculto' : 'El mensaje no estaba oculto');
    }
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: hidden ? 'ocultar_mensaje' : 'mostrar_mensaje',
      targetUserId: context.authorId,
      topicId: topic.id,
      postId,
      details: `«${topic.title}»`,
    });
    return { hidden };
  }

  /** Reportes que puede atender quien mira (por estado). */
  async reports(viewer: Viewer, options: { status?: ReportStatus; limit: number; offset: number }): Promise<Report[]> {
    const scope = await this.scope(viewer);
    if (!scope.manager && !viewer.isAdmin && !scope.resolver.canAnywhere('forum.delete')) {
      throw new ForbiddenException('No moderas ningún foro');
    }
    // Se pide de más y se filtra por los foros que modera (los gestores ven todos).
    const all = await listReports(this.pool, viewer.communityId, { status: options.status, limit: 500, offset: 0 });
    return all.filter((report) => canHandle(viewer, scope, report.forumId)).slice(options.offset, options.offset + options.limit);
  }

  async closeReport(viewer: Viewer, id: string, input: { status: 'resuelto' | 'descartado'; note: string }): Promise<Report> {
    const report = await findReport(this.pool, viewer.communityId, id);
    if (!report) throw new NotFoundException('El reporte no existe');
    const scope = await this.scope(viewer);
    if (!canHandle(viewer, scope, report.forumId)) throw new ForbiddenException('Ese reporte es de un foro que no moderas');
    const closed = await closeReport(this.pool, viewer.communityId, id, { ...input, userId: viewer.userId });
    if (!closed) throw new ConflictException('Ese reporte ya estaba cerrado');
    // Descartado el último reporte abierto de un mensaje oculto, el mensaje vuelve a verse.
    const postId = report.postId;
    if (input.status === 'descartado' && postId) {
      await this.quietly(async () => {
        const hiddenAt = await findPostHiddenAt(this.pool, viewer.communityId, postId);
        if (hiddenAt && (await countOpenReportsOnPost(this.pool, viewer.communityId, postId)) === 0) {
          if (await setPostHidden(this.pool, viewer.communityId, postId, false)) {
            await logModeration(this.pool, viewer.communityId, {
              actorId: viewer.userId,
              action: 'mostrar_mensaje',
              targetUserId: report.reportedUserId,
              topicId: report.topicId,
              postId,
              details: [report.topicTitle ? `«${report.topicTitle}»` : '', 'reportes descartados'].filter(Boolean).join(' · '),
            });
          }
        }
      });
    }
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: input.status === 'resuelto' ? 'resolver_reporte' : 'descartar_reporte',
      targetUserId: report.reportedUserId,
      topicId: report.topicId,
      postId: report.postId,
      details: [report.topicTitle ? `«${report.topicTitle}»` : '', input.note].filter(Boolean).join(' · '),
    });
    return closed;
  }

  // ---------- Sanciones ----------

  async sanctions(viewer: Viewer, options: { userId?: string; activeOnly: boolean; limit: number; offset: number }) {
    await this.requireManager(viewer);
    return listSanctions(this.pool, viewer.communityId, options);
  }

  /**
   * Silenciar o expulsar a un miembro (no a administradores ni a uno mismo), por horas o para
   * siempre, o advertirle (sin efecto ni duración). La persona recibe un aviso en la campana.
   */
  async sanction(viewer: Viewer, input: { userId: string; kind: SanctionKind; reason: string; hours: number | null }) {
    await this.requireManager(viewer);
    if (input.userId === viewer.userId) throw new BadRequestException('No te puedes sancionar a ti');
    const role = await findMembershipRole(this.pool, viewer.communityId, input.userId);
    if (role === null) throw new NotFoundException('Esa persona no es miembro de la comunidad');
    if (role === 'admin') throw new ForbiddenException('No se puede sancionar a un administrador');
    const warning = input.kind === 'advertencia';
    const expiresAt = warning || input.hours === null ? null : new Date(Date.now() + input.hours * 3600_000);
    const saved = await createSanction(this.pool, viewer.communityId, { ...input, expiresAt, createdBy: viewer.userId });
    const until = warning ? '' : sanctionUntil(saved.expiresAt?.toISOString() ?? null);
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: input.kind === 'expulsion' ? 'expulsar' : warning ? 'advertir' : 'silenciar',
      targetUserId: input.userId,
      details: [until, input.reason].filter(Boolean).join(' · '),
    });
    const headline = warning ? 'Has recibido una advertencia' : input.kind === 'expulsion' ? `Te han expulsado (${until})` : `Te han silenciado (${until})`;
    await this.quietly(() =>
      notifySanction(this.pool, viewer.communityId, {
        userId: input.userId,
        sanctionId: saved.id,
        actorId: null,
        details: input.reason ? `${headline}. Motivo: ${input.reason}` : headline,
      }),
    );
    return saved;
  }

  async revokeSanction(viewer: Viewer, id: string) {
    await this.requireManager(viewer);
    const revoked = await revokeSanction(this.pool, viewer.communityId, id, viewer.userId);
    if (!revoked) throw new NotFoundException('Esa sanción no existe o ya no está vigente');
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: revoked.kind === 'expulsion' ? 'levantar_expulsion' : 'levantar_silencio',
      targetUserId: revoked.userId,
    });
    return revoked;
  }

  // ---------- Historial ----------

  async log(viewer: Viewer, options: { userId?: string; limit: number; offset: number }) {
    await this.requireManager(viewer);
    return listModerationLog(this.pool, viewer.communityId, options);
  }
}

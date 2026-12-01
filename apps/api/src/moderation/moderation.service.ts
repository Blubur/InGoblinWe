import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  closeReport,
  countOpenReportsByForum,
  createReport,
  createSanction,
  findMembershipRole,
  findPostBody,
  findPostContext,
  findReport,
  findTopic,
  getModerationSettings,
  listModerationLog,
  listReports,
  listSanctions,
  logModeration,
  revokeSanction,
  saveModerationSettings,
  type AccessResolver,
  type ModerationSettings,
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

/**
 * Moderación de la comunidad (documento unificado §10 y 20.1): reportes de mensajes, sanciones
 * (silencio y expulsión), filtro de palabras, motivos de reporte y el historial de acciones.
 * - Reportar: cualquier miembro que pueda ver el mensaje (no los suyos).
 * - Atender reportes: quien gestiona la moderación (moderation.manage) o los moderadores del foro
 *   del mensaje (forum.delete allí).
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

  async saveSettings(viewer: Viewer, settings: ModerationSettings): Promise<ModerationSettings> {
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
      details: `${saved.reportReasons.length} motivos de reporte, ${saved.wordFilter.length} palabras en el filtro`,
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
    const { reportReasons } = await getModerationSettings(this.pool, viewer.communityId);
    if (!reportReasons.some((reason) => reason.clave === input.reason)) throw new BadRequestException('Elige un motivo de la lista');
    await this.limiter.hit(`reportes:${viewer.communityId}:${viewer.userId}`, LIMITS.reports);
    const body = await findPostBody(this.pool, viewer.communityId, postId);
    const excerpt = htmlToText(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const result = await createReport(this.pool, viewer.communityId, {
      postId,
      topicId: topic.id,
      forumId: topic.forumId,
      reportedUserId: context.authorId,
      reporterId: viewer.userId,
      reason: input.reason,
      comment: input.comment,
      excerpt,
    });
    if (!result.ok) throw new ConflictException('Ya has reportado este mensaje: los moderadores lo están revisando');
    return { id: result.id };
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

  /** Silenciar o expulsar a un miembro (no a administradores ni a uno mismo), por horas o para siempre. */
  async sanction(viewer: Viewer, input: { userId: string; kind: SanctionKind; reason: string; hours: number | null }) {
    await this.requireManager(viewer);
    if (input.userId === viewer.userId) throw new BadRequestException('No te puedes sancionar a ti');
    const role = await findMembershipRole(this.pool, viewer.communityId, input.userId);
    if (role === null) throw new NotFoundException('Esa persona no es miembro de la comunidad');
    if (role === 'admin') throw new ForbiddenException('No se puede sancionar a un administrador');
    const expiresAt = input.hours === null ? null : new Date(Date.now() + input.hours * 3600_000);
    const saved = await createSanction(this.pool, viewer.communityId, { ...input, expiresAt, createdBy: viewer.userId });
    await logModeration(this.pool, viewer.communityId, {
      actorId: viewer.userId,
      action: input.kind === 'expulsion' ? 'expulsar' : 'silenciar',
      targetUserId: input.userId,
      details: [sanctionUntil(saved.expiresAt?.toISOString() ?? null), input.reason].filter(Boolean).join(' · '),
    });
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

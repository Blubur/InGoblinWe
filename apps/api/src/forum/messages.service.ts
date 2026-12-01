import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  addParticipants,
  addPrivateMessage,
  countConversations,
  countPrivateMessages,
  countUnreadConversations,
  createConversation,
  findConversation,
  listCommunityMembers,
  listConversations,
  listParticipantIds,
  listPrivateMessages,
  markConversationRead,
  MAX_PARTICIPANTS,
  notifyPrivateMessage,
  type Conversation,
  type PageOptions,
  type Pool,
  type PrivateMessage,
} from '@goblins/database';
import { cleanPostHtml } from './post-html';
import type { CreateConversationInput } from './schemas';
import { requireCanParticipate, type Viewer } from './viewer';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import { getModerationSettings } from '@goblins/database';
import { filterHtml, filterText } from './word-filter';

/** Conversación abierta: además, si quien mira puede añadir participantes. */
export type ConversationDetail = Conversation & { canAddParticipants: boolean; messageCount: number };

/** HTML de un mensaje privado: la lista blanca del foro, nunca con scripts. */
function cleanBody(body: string): string {
  const clean = cleanPostHtml(body, false);
  if (clean.isEmpty) throw new BadRequestException('El mensaje está vacío');
  if (clean.html.length > 100_000) throw new BadRequestException('El mensaje es demasiado largo');
  return clean.html;
}

const NOT_FOUND = 'La conversación no existe';

/**
 * Mensajes privados entre miembros de una comunidad. Solo quien participa ve una conversación
 * (para el resto, incluidos los administradores, responde 404 como si no existiera). Se escribe
 * siempre como la propia cuenta. Quien la empieza puede añadir participantes (hasta 20 en total).
 */
export class MessagesService {
  constructor(
    private readonly pool: Pool,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  async list(viewer: Viewer, page: PageOptions): Promise<{ conversations: Conversation[]; total: number; unread: number }> {
    const [conversations, total, unread] = await Promise.all([
      listConversations(this.pool, viewer.communityId, viewer.userId, page),
      countConversations(this.pool, viewer.communityId, viewer.userId),
      countUnreadConversations(this.pool, viewer.communityId, viewer.userId),
    ]);
    return { conversations, total, unread };
  }

  /** Miembros a los que se puede escribir (todos menos uno mismo): solo id, nombre y avatar. */
  async recipients(viewer: Viewer): Promise<{ userId: string; displayName: string }[]> {
    const members = await listCommunityMembers(this.pool, viewer.communityId);
    return members.filter((m) => m.userId !== viewer.userId).map(({ userId, displayName }) => ({ userId, displayName }));
  }

  async unread(viewer: Viewer): Promise<number> {
    return countUnreadConversations(this.pool, viewer.communityId, viewer.userId);
  }

  private async requireConversation(viewer: Viewer, id: string): Promise<Conversation> {
    const conversation = await findConversation(this.pool, viewer.communityId, id, viewer.userId);
    if (!conversation) throw new NotFoundException(NOT_FOUND);
    return conversation;
  }

  private async detail(viewer: Viewer, conversation: Conversation): Promise<ConversationDetail> {
    return {
      ...conversation,
      canAddParticipants: conversation.createdBy === viewer.userId && conversation.participants.length < MAX_PARTICIPANTS,
      messageCount: await countPrivateMessages(this.pool, viewer.communityId, conversation.id),
    };
  }

  /** Filtro de palabras de la comunidad (también en los mensajes privados). */
  private async wordFilter(viewer: Viewer, html: string, subject?: string): Promise<{ html: string; subject?: string }> {
    const { wordFilter } = await getModerationSettings(this.pool, viewer.communityId);
    if (wordFilter.length === 0) return { html, subject };
    const body = filterHtml(html, wordFilter);
    if (!body.ok) throw new BadRequestException(`El mensaje contiene una palabra no permitida en esta comunidad: «${body.word}»`);
    if (subject === undefined) return { html: body.text };
    const heading = filterText(subject, wordFilter);
    if (!heading.ok) throw new BadRequestException(`El asunto contiene una palabra no permitida en esta comunidad: «${heading.word}»`);
    return { html: body.text, subject: heading.text };
  }

  async create(viewer: Viewer, input: CreateConversationInput): Promise<ConversationDetail> {
    requireCanParticipate(viewer);
    await this.limiter.hit(`privados:${viewer.communityId}:${viewer.userId}`, LIMITS.privateMessages);
    const filtered = await this.wordFilter(viewer, cleanBody(input.body), input.subject);
    const body = filtered.html;
    input = { ...input, subject: filtered.subject ?? input.subject };
    const result = await createConversation(this.pool, viewer.communityId, {
      createdBy: viewer.userId,
      subject: input.subject,
      participantIds: input.participantIds,
      body,
    });
    if (!result.ok) {
      if (result.reason === 'no_participants') throw new BadRequestException('Elige al menos a otra persona');
      if (result.reason === 'too_many') throw new BadRequestException(`Como mucho ${MAX_PARTICIPANTS} participantes`);
      throw new BadRequestException('Alguna de esas personas no es miembro de la comunidad');
    }
    await this.notify(viewer, result.conversationId, result.messageId);
    return this.detail(viewer, await this.requireConversation(viewer, result.conversationId));
  }

  /** Abre la conversación (sin marcarla leída: eso lo hace markRead al ver la última página). */
  async get(viewer: Viewer, id: string): Promise<ConversationDetail> {
    return this.detail(viewer, await this.requireConversation(viewer, id));
  }

  async messages(viewer: Viewer, id: string, page: PageOptions): Promise<PrivateMessage[]> {
    await this.requireConversation(viewer, id);
    return listPrivateMessages(this.pool, viewer.communityId, id, page);
  }

  async reply(viewer: Viewer, id: string, rawBody: string): Promise<PrivateMessage> {
    await this.requireConversation(viewer, id);
    requireCanParticipate(viewer);
    await this.limiter.hit(`privados:${viewer.communityId}:${viewer.userId}`, LIMITS.privateMessages);
    const message = await addPrivateMessage(this.pool, viewer.communityId, id, viewer.userId, (await this.wordFilter(viewer, cleanBody(rawBody))).html);
    if (!message) throw new NotFoundException(NOT_FOUND);
    await this.notify(viewer, id, message.id);
    return message;
  }

  async addParticipants(viewer: Viewer, id: string, userIds: string[]): Promise<ConversationDetail> {
    const conversation = await this.requireConversation(viewer, id);
    if (conversation.createdBy !== viewer.userId) {
      throw new ForbiddenException('Solo quien empezó la conversación puede añadir participantes');
    }
    const result = await addParticipants(this.pool, viewer.communityId, id, userIds);
    if (!result.ok) {
      if (result.reason === 'too_many') throw new BadRequestException(`Como mucho ${MAX_PARTICIPANTS} participantes`);
      throw new BadRequestException('Alguna de esas personas no es miembro de la comunidad');
    }
    return this.detail(viewer, await this.requireConversation(viewer, id));
  }

  async markRead(viewer: Viewer, id: string): Promise<void> {
    await this.requireConversation(viewer, id);
    await markConversationRead(this.pool, viewer.communityId, id, viewer.userId);
  }

  /** Avisa a los demás participantes. Si falla, el mensaje ya está enviado: no se deshace. */
  private async notify(viewer: Viewer, conversationId: string, messageId: string): Promise<void> {
    try {
      const recipients = await listParticipantIds(this.pool, viewer.communityId, conversationId);
      await notifyPrivateMessage(this.pool, viewer.communityId, conversationId, messageId, viewer.userId, recipients);
    } catch (error) {
      console.error('[privados] no se pudieron crear los avisos:', error instanceof Error ? error.message : error);
    }
  }
}

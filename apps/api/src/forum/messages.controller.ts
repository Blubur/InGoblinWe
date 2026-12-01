import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from './forum.controller';
import { MessagesService } from './messages.service';
import { addParticipantsSchema, createConversationSchema, idSchema, pageSchema, privateMessageSchema } from './schemas';

/** Mensajes privados de una comunidad. Como el foro: solo miembros con sesión iniciada. */
@Controller('conversations')
export class MessagesController {
  constructor(@Inject(MessagesService) private readonly messages: MessagesService) {}

  @Get()
  async list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.messages.list(requireViewer(req), parse(pageSchema, query));
  }

  @Get('unread-count')
  async unread(@Req() req: AuthRequest) {
    return { unread: await this.messages.unread(requireViewer(req)) };
  }

  /** A quién se puede escribir (cualquier miembro, no solo los administradores como en /members). */
  @Get('recipients')
  async recipients(@Req() req: AuthRequest) {
    return { members: await this.messages.recipients(requireViewer(req)) };
  }

  @Post()
  async create(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { conversation: await this.messages.create(viewer, parse(createConversationSchema, body)) };
  }

  @Get(':id')
  async get(@Req() req: AuthRequest, @Param('id') id: string) {
    return { conversation: await this.messages.get(requireViewer(req), parse(idSchema, id)) };
  }

  @Get(':id/messages')
  async listMessages(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    return { messages: await this.messages.messages(viewer, parse(idSchema, id), parse(pageSchema, query)) };
  }

  @Post(':id/messages')
  async reply(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const input = parse(privateMessageSchema, body);
    return { message: await this.messages.reply(viewer, parse(idSchema, id), input.body) };
  }

  @Post(':id/participants')
  async addParticipants(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const input = parse(addParticipantsSchema, body);
    return { conversation: await this.messages.addParticipants(viewer, parse(idSchema, id), input.userIds) };
  }

  @Post(':id/read')
  @HttpCode(204)
  async markRead(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.messages.markRead(requireViewer(req), parse(idSchema, id));
  }
}

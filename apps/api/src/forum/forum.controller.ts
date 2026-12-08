import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { ForumService } from './forum.service';
import { FIELD_ICONS } from './profile-values';
import { sanctionUntil, type Viewer } from './viewer';
import {
  createCategorySchema,
  createForumSchema,
  createPostSchema,
  createTopicSchema,
  idSchema,
  markReadSchema,
  memberRefSchema,
  shortIdsQuery,
  createProfileFieldSchema,
  createProfileSectionSchema,
  profileSectionOrderSchema,
  profileSectionTextSchema,
  updateProfileSectionSchema,
  fieldValuesSchema,
  updateProfileFieldSchema,
  createCharacterSchema,
  updateCharacterSchema,
  createPrefixSchema,
  topicListSchema,
  updatePrefixSchema,
  voteSchema,
  mergeTopicSchema,
  moveTopicSchema,
  splitTopicSchema,
  subscriptionSchema,
  pageSchema,
  updateCategorySchema,
  updateForumSchema,
  updatePostSchema,
  updateTopicSchema,
} from './schemas';

/**
 * Foro de una comunidad. No hay invitados: todo exige haber iniciado sesión y ser miembro
 * de la comunidad a la que va dirigida la petición. Qué puede hacer cada miembro (leer, crear
 * temas, moderar, gestionar) lo decide ForumService con los grupos y las reglas de permiso.
 *
 * La comunidad sale siempre de req.tenant (resuelta por el host), nunca del cuerpo ni de la
 * URL, y el autor de un tema o mensaje es siempre quien hace la petición.
 */
export function requireViewer(req: AuthRequest): Viewer {
  if (req.tenant?.kind !== 'community') {
    throw new ForbiddenException('Esta operación solo está disponible dentro de una comunidad');
  }
  if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
  if (req.auth.role !== 'admin' && req.auth.role !== 'member') {
    throw new ForbiddenException('No perteneces a esta comunidad');
  }
  const sanction = req.auth.sanction;
  if (sanction?.kind === 'expulsion') {
    const reason = sanction.reason ? ` Motivo: ${sanction.reason}` : '';
    throw new ForbiddenException(`Estás expulsado de esta comunidad (${sanctionUntil(sanction.expiresAt)}).${reason}`);
  }
  return {
    communityId: req.tenant.community.id,
    userId: req.auth.userId,
    isAdmin: req.auth.role === 'admin',
    // Solo si hace falta (así el objeto queda igual para quien ya está verificado).
    ...(req.auth.mustVerifyEmail ? { mustVerifyEmail: true } : {}),
    ...(sanction?.kind === 'silencio' ? { silenced: { until: sanction.expiresAt, reason: sanction.reason } } : {}),
  };
}

@Controller()
export class ForumController {
  constructor(@Inject(ForumService) private readonly forum: ForumService) {}

  // ---------- Categorías ----------

  @Get('categories')
  async listCategories(@Req() req: AuthRequest) {
    return { categories: await this.forum.listCategories(requireViewer(req)) };
  }

  @Post('categories')
  async createCategory(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { category: await this.forum.createCategory(viewer, parse(createCategorySchema, body)) };
  }

  @Patch('categories/:id')
  async updateCategory(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const category = await this.forum.updateCategory(viewer, parse(idSchema, id), parse(updateCategorySchema, body));
    return { category };
  }

  @Delete('categories/:id')
  @HttpCode(204)
  async deleteCategory(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const viewer = requireViewer(req);
    await this.forum.deleteCategory(viewer, parse(idSchema, id));
  }

  // ---------- Foros y subforos ----------

  @Get('forums')
  async listForums(@Req() req: AuthRequest) {
    return { forums: await this.forum.listForums(requireViewer(req)) };
  }

  @Post('forums')
  async createForum(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { forum: await this.forum.createForum(viewer, parse(createForumSchema, body)) };
  }

  @Patch('forums/:id')
  async updateForum(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const forum = await this.forum.updateForum(viewer, parse(idSchema, id), parse(updateForumSchema, body));
    return { forum };
  }

  @Delete('forums/:id')
  @HttpCode(204)
  async deleteForum(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const viewer = requireViewer(req);
    await this.forum.deleteForum(viewer, parse(idSchema, id));
  }

  // ---------- Temas ----------

  /** Temas de un foro; ?prefijo=<id> filtra por prefijo. */
  @Get('forums/:id/topics')
  async listTopics(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    const { prefijo, ...page } = parse(topicListSchema, query);
    const topics = await this.forum.listTopics(viewer, parse(idSchema, id), { ...page, prefixId: prefijo });
    return { topics };
  }

  // ---------- Personajes ----------

  /** Nombres de cuentas y personajes para autocompletar las @menciones. */
  @Get('mention-names')
  async mentionNames(@Req() req: AuthRequest) {
    return { names: await this.forum.mentionNames(requireViewer(req)) };
  }

  /** Personajes de una persona en esta comunidad: ?de=<userId>; sin él, los propios. */
  @Get('characters')
  async listCharacters(@Req() req: AuthRequest, @Query('de') of?: string) {
    const viewer = requireViewer(req);
    return { characters: await this.forum.listCharacters(viewer, of ? parse(idSchema, of) : undefined) };
  }

  /** Por id o por número de personaje (/pj12). */
  @Get('characters/:id')
  async getCharacter(@Req() req: AuthRequest, @Param('id') id: string) {
    return { character: await this.forum.getCharacter(requireViewer(req), parse(memberRefSchema, id)) };
  }

  /**
   * Números cortos para los enlaces: ?usuarios=<id>,<id>&personajes=<id>. Devuelve
   * { users: {id: número}, characters: {id: número} } (los que no existen no salen).
   */
  @Get('short-ids')
  async shortIds(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuarios, personajes } = parse(shortIdsQuery, query);
    return this.forum.shortIds(requireViewer(req), { userIds: usuarios, characterIds: personajes });
  }

  @Post('characters')
  async createCharacter(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { character: await this.forum.createCharacter(viewer, parse(createCharacterSchema, body)) };
  }

  @Patch('characters/:id')
  async updateCharacter(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { character: await this.forum.updateCharacter(viewer, parse(idSchema, id), parse(updateCharacterSchema, body)) };
  }

  @Delete('characters/:id')
  @HttpCode(204)
  async deleteCharacter(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.forum.deleteCharacter(requireViewer(req), parse(idSchema, id));
  }

  // ---------- Campos de perfil personalizados ----------

  @Get('profile-fields')
  async listProfileFields(@Req() req: AuthRequest) {
    return { fields: await this.forum.listProfileFields(requireViewer(req)), icons: FIELD_ICONS };
  }

  @Post('profile-fields')
  async createProfileField(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { field: await this.forum.createProfileField(viewer, parse(createProfileFieldSchema, body)) };
  }

  @Patch('profile-fields/:id')
  async updateProfileField(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { field: await this.forum.updateProfileField(viewer, parse(idSchema, id), parse(updateProfileFieldSchema, body)) };
  }

  @Delete('profile-fields/:id')
  @HttpCode(204)
  async deleteProfileField(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.forum.deleteProfileField(requireViewer(req), parse(idSchema, id));
  }

  /** Mis valores de los campos de cuenta en esta comunidad ({ values: { idDelCampo: valor } }). */
  @Put('profile-fields/mine')
  async setMyFields(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { values: await this.forum.setMyFields(viewer, parse(fieldValuesSchema, body).values) };
  }

  /** Valores de los campos de una cuenta de la comunidad. */
  @Get('users/:id/fields')
  async userFields(@Req() req: AuthRequest, @Param('id') id: string) {
    return { values: await this.forum.fieldValuesOf(requireViewer(req), { userId: parse(idSchema, id) }) };
  }

  // ---------- Secciones del perfil (quien gestiona los campos de perfil) ----------

  @Get('profile-sections')
  async listProfileSections(@Req() req: AuthRequest) {
    return { sections: await this.forum.listProfileSections(requireViewer(req)) };
  }

  @Post('profile-sections')
  async createProfileSection(@Req() req: AuthRequest, @Body() body: unknown) {
    return { section: await this.forum.createProfileSection(requireViewer(req), parse(createProfileSectionSchema, body)) };
  }

  /** Orden de las secciones: { ids } de arriba abajo. */
  @Put('profile-sections/order')
  async orderProfileSections(@Req() req: AuthRequest, @Body() body: unknown) {
    return { sections: await this.forum.reorderProfileSections(requireViewer(req), parse(profileSectionOrderSchema, body).ids) };
  }

  @Patch('profile-sections/:id')
  async updateProfileSection(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { section: await this.forum.updateProfileSection(viewer, parse(idSchema, id), parse(updateProfileSectionSchema, body)) };
  }

  @Delete('profile-sections/:id')
  @HttpCode(204)
  async deleteProfileSection(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.forum.deleteProfileSection(requireViewer(req), parse(idSchema, id));
  }

  /** Lo que escribo en una sección de texto libre de mi perfil ({ body }: HTML; vacío = borrarlo). */
  @Put('profile-sections/:id/mine')
  async setMyProfileText(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return await this.forum.setMyProfileText(viewer, parse(idSchema, id), parse(profileSectionTextSchema, body).body);
  }

  @Get('characters/:id/fields')
  async characterFields(@Req() req: AuthRequest, @Param('id') id: string) {
    return { values: await this.forum.characterFieldValues(requireViewer(req), parse(idSchema, id)) };
  }

  @Put('characters/:id/fields')
  async setCharacterFields(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { values: await this.forum.setCharacterFields(viewer, parse(idSchema, id), parse(fieldValuesSchema, body).values) };
  }

  // ---------- Prefijos (los gestionan los administradores) ----------

  @Get('prefixes')
  async listPrefixes(@Req() req: AuthRequest) {
    return { prefixes: await this.forum.listPrefixes(requireViewer(req)) };
  }

  @Post('prefixes')
  async createPrefix(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { prefix: await this.forum.createPrefix(viewer, parse(createPrefixSchema, body)) };
  }

  @Patch('prefixes/:id')
  async updatePrefix(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { prefix: await this.forum.updatePrefix(viewer, parse(idSchema, id), parse(updatePrefixSchema, body)) };
  }

  @Delete('prefixes/:id')
  @HttpCode(204)
  async deletePrefix(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.forum.deletePrefix(requireViewer(req), parse(idSchema, id));
  }

  // ---------- Encuestas ----------

  @Get('topics/:id/poll')
  async getPoll(@Req() req: AuthRequest, @Param('id') id: string) {
    return { poll: await this.forum.getPoll(requireViewer(req), parse(idSchema, id)) };
  }

  @Post('topics/:id/poll/vote')
  @HttpCode(200)
  async vote(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { poll: await this.forum.vote(viewer, parse(idSchema, id), parse(voteSchema, body).optionIds) };
  }

  @Post('forums/:id/topics')
  async createTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.forum.createTopic(viewer, parse(idSchema, id), parse(createTopicSchema, body));
  }

  @Get('topics/:id')
  async getTopic(@Req() req: AuthRequest, @Param('id') id: string) {
    const viewer = requireViewer(req);
    return { topic: await this.forum.getTopic(viewer, parse(idSchema, id)) };
  }

  /** Cambiar un tema ({ title?, isPinned?, isLocked? }): ver ForumService.updateTopic. */
  @Patch('topics/:id')
  async updateTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { topic: await this.forum.updateTopic(viewer, parse(idSchema, id), parse(updateTopicSchema, body)) };
  }

  /** Leído hasta ese mensaje ({ postId }): la web lo llama con el último mensaje que muestra. */
  @Post('topics/:id/read')
  @HttpCode(204)
  async markRead(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.forum.markRead(viewer, parse(idSchema, id), parse(markReadSchema, body).postId);
  }

  /** Marcar como leído todo lo de la comunidad. */
  @Post('read-all')
  @HttpCode(204)
  async markAllRead(@Req() req: AuthRequest): Promise<void> {
    await this.forum.markAllRead(requireViewer(req));
  }

  /** Seguir o dejar de seguir un tema ({ subscribed }). */
  @Put('topics/:id/subscription')
  @HttpCode(204)
  async setSubscription(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.forum.setSubscription(viewer, parse(idSchema, id), parse(subscriptionSchema, body).subscribed);
  }

  /** Mover un tema a otro foro ({ forumId }): moderadores (forum.delete) y administradores. */
  @Post('topics/:id/move')
  @HttpCode(200)
  async moveTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { topic: await this.forum.moveTopic(viewer, parse(idSchema, id), parse(moveTopicSchema, body).forumId) };
  }

  /** Dividir un tema ({ postIds, title, forumId? }): los mensajes elegidos pasan a un tema nuevo. */
  @Post('topics/:id/split')
  async splitTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { topic: await this.forum.splitTopic(viewer, parse(idSchema, id), parse(splitTopicSchema, body)) };
  }

  /** Unir este tema con otro ({ targetTopicId }): sus mensajes pasan al otro y este desaparece. */
  @Post('topics/:id/merge')
  @HttpCode(200)
  async mergeTopic(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const target = parse(mergeTopicSchema, body).targetTopicId;
    return { topic: await this.forum.mergeTopic(viewer, parse(idSchema, id), target) };
  }

  // ---------- Avisos ----------

  @Get('notifications')
  async listNotifications(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.forum.listNotifications(requireViewer(req), parse(pageSchema, query));
  }

  @Get('notifications/unread-count')
  async unreadNotifications(@Req() req: AuthRequest) {
    return { unread: await this.forum.unreadNotifications(requireViewer(req)) };
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  async markNotificationRead(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.forum.markNotificationRead(requireViewer(req), parse(idSchema, id));
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  async markAllNotificationsRead(@Req() req: AuthRequest): Promise<void> {
    await this.forum.markAllNotificationsRead(requireViewer(req));
  }

  // ---------- Mensajes ----------

  /** Tema de un mensaje y cuántos tiene delante (para abrir su página desde un enlace). */
  @Get('posts/:id/position')
  async postPosition(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.forum.postPosition(requireViewer(req), parse(idSchema, id));
  }

  /** Versiones anteriores de un mensaje (autor, moderadores y administradores). */
  @Get('posts/:id/revisions')
  async postRevisions(@Req() req: AuthRequest, @Param('id') id: string) {
    return { revisions: await this.forum.postRevisions(requireViewer(req), parse(idSchema, id)) };
  }

  @Get('topics/:id/posts')
  async listPosts(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    return this.forum.listPostPage(viewer, parse(idSchema, id), parse(pageSchema, query));
  }

  @Post('topics/:id/posts')
  async createPost(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const post = await this.forum.createPost(viewer, parse(idSchema, id), parse(createPostSchema, body));
    return { post };
  }

  /** Editar un mensaje: su autor (con el tema abierto) o el administrador. */
  @Patch('posts/:id')
  async editPost(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    const post = await this.forum.editPost(viewer, parse(idSchema, id), parse(updatePostSchema, body));
    return { post };
  }

  /**
   * Borrar un mensaje: deja un hueco «Mensaje borrado». Si es el primero del tema, borra el tema
   * entero y responde { deleted: 'topic', forumId } para que la web vuelva al foro.
   */
  @Delete('posts/:id')
  @HttpCode(200)
  async deletePost(@Req() req: AuthRequest, @Param('id') id: string) {
    const viewer = requireViewer(req);
    return this.forum.deletePost(viewer, parse(idSchema, id));
  }
}

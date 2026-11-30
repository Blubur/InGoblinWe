import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  createCategory,
  createForum,
  createPost,
  createTopic,
  deleteCategory,
  deleteForum,
  findForum,
  findTopic,
  listCategories,
  listForums,
  listPosts,
  listTopics,
  listUnlistedTopicIds,
  updateCategory,
  updateForum,
  type Category,
  type Forum,
  type PageOptions,
  type Pool,
  type Post,
  type Topic,
} from '@goblins/database';
import type {
  CreateCategoryInput,
  CreateForumInput,
  CreatePostInput,
  CreateTopicInput,
  UpdateCategoryInput,
  UpdateForumInput,
} from './schemas';
import { requireEntry, requirePermission, resolverFor, type Viewer } from './viewer';

/**
 * Lógica del foro. Recibe siempre el Viewer (la comunidad la resolvió el middleware a partir del
 * host, nunca viene del cliente) y decide aquí qué puede hacer cada persona: administradores,
 * grupos y reglas de permiso se resuelven en el resolutor de @goblins/database.
 *
 * Lo que una persona no puede ver (secreto, o dentro de algo secreto) responde 404 igual que lo
 * que no existe; lo visible pero privado responde 403.
 */
export class ForumService {
  constructor(private readonly pool: Pool) {}

  // ---------- Categorías ----------

  async listCategories(viewer: Viewer): Promise<(Category & { accessible: boolean })[]> {
    const [categories, resolver] = await Promise.all([
      listCategories(this.pool, viewer.communityId),
      resolverFor(this.pool, viewer),
    ]);
    const result: (Category & { accessible: boolean })[] = [];
    for (const category of categories) {
      const access = resolver.categoryAccess(category.id);
      if (access?.listed) result.push({ ...category, accessible: access.allowed });
    }
    return result;
  }

  async createCategory(viewer: Viewer, input: CreateCategoryInput): Promise<Category> {
    const resolver = await resolverFor(this.pool, viewer);
    requirePermission(resolver.can('category.create'), 'No tienes permiso para crear categorías');
    return createCategory(this.pool, viewer.communityId, input);
  }

  /** Cambiar nombre o posición es cosa de los administradores. */
  async updateCategory(viewer: Viewer, categoryId: string, changes: UpdateCategoryInput): Promise<Category> {
    requirePermission(viewer.isAdmin, 'Solo los administradores de la comunidad pueden hacer esto');
    const category = await updateCategory(this.pool, viewer.communityId, categoryId, changes);
    if (!category) throw new NotFoundException('La categoría no existe');
    return category;
  }

  async deleteCategory(viewer: Viewer, categoryId: string): Promise<void> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.categoryAccess(categoryId), 'La categoría no existe');
    requirePermission(resolver.can('category.delete', { categoryId }), 'No tienes permiso para borrar categorías');
    const result = await deleteCategory(this.pool, viewer.communityId, categoryId);
    if (result === 'not_found') throw new NotFoundException('La categoría no existe');
    if (result === 'not_empty') throw new ConflictException('La categoría tiene foros: muévelos o bórralos antes');
  }

  // ---------- Foros y subforos ----------

  /** canCreateTopic dice a la web si debe ofrecer el formulario de tema nuevo (la API lo comprueba igual al crear). */
  async listForums(viewer: Viewer): Promise<(Forum & { accessible: boolean; canCreateTopic: boolean })[]> {
    const resolver = await resolverFor(this.pool, viewer);
    // Los temas secretos no cuentan en el número de temas de los foros.
    const excludeTopicIds = await listUnlistedTopicIds(this.pool, viewer.communityId, resolver);
    const forums = await listForums(this.pool, viewer.communityId, { excludeTopicIds });
    const result: (Forum & { accessible: boolean; canCreateTopic: boolean })[] = [];
    for (const forum of forums) {
      const access = resolver.forumAccess(forum.id);
      if (!access?.listed) continue;
      const canCreateTopic = access.allowed && resolver.can('forum.create_topic', { forumId: forum.id });
      result.push({ ...forum, accessible: access.allowed, canCreateTopic });
    }
    return result;
  }

  async createForum(viewer: Viewer, input: CreateForumInput): Promise<Forum> {
    const resolver = await resolverFor(this.pool, viewer);
    const notFound = 'La categoría o el foro padre no existe, o el foro padre está en otra categoría';
    requireEntry(
      input.parentForumId ? resolver.forumAccess(input.parentForumId) : resolver.categoryAccess(input.categoryId),
      notFound,
    );
    requirePermission(
      resolver.can('forum.create', input.parentForumId ? { forumId: input.parentForumId } : { categoryId: input.categoryId }),
      'No tienes permiso para crear foros aquí',
    );
    const result = await createForum(this.pool, viewer.communityId, input);
    if (!result.ok) throw new NotFoundException(notFound);
    return result.forum;
  }

  /** Bloquear o desbloquear pide forum.lock; el resto de cambios, ser administrador. */
  async updateForum(viewer: Viewer, forumId: string, changes: UpdateForumInput): Promise<Forum> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    const { isLocked, ...rest } = changes;
    if (isLocked !== undefined) {
      requirePermission(resolver.can('forum.lock', { forumId }), 'No tienes permiso para bloquear foros');
    }
    if (Object.values(rest).some((value) => value !== undefined)) {
      requirePermission(viewer.isAdmin, 'Solo los administradores de la comunidad pueden hacer esto');
    }
    const forum = await updateForum(this.pool, viewer.communityId, forumId, changes);
    if (!forum) throw new NotFoundException('El foro no existe');
    return forum;
  }

  async deleteForum(viewer: Viewer, forumId: string): Promise<void> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    requirePermission(resolver.can('forum.delete', { forumId }), 'No tienes permiso para borrar foros');
    const result = await deleteForum(this.pool, viewer.communityId, forumId);
    if (result === 'not_found') throw new NotFoundException('El foro no existe');
    if (result === 'not_empty') throw new ConflictException('El foro tiene subforos o temas: vacíalo antes de borrarlo');
  }

  // ---------- Temas ----------

  async listTopics(viewer: Viewer, forumId: string, page: PageOptions): Promise<Topic[]> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    if (!(await findForum(this.pool, viewer.communityId, forumId))) throw new NotFoundException('El foro no existe');
    const excludeTopicIds = await listUnlistedTopicIds(this.pool, viewer.communityId, resolver);
    return listTopics(this.pool, viewer.communityId, forumId, { ...page, excludeTopicIds });
  }

  async createTopic(
    viewer: Viewer,
    forumId: string,
    input: CreateTopicInput,
  ): Promise<{ topic: Topic; post: Post }> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    requirePermission(resolver.can('forum.create_topic', { forumId }), 'No tienes permiso para crear temas aquí');
    const result = await createTopic(this.pool, viewer.communityId, { forumId, authorId: viewer.userId, ...input });
    if (result.ok) return { topic: result.topic, post: result.post };
    if (result.reason === 'forum_not_found') throw new NotFoundException('El foro no existe');
    if (result.reason === 'forum_locked') throw new ForbiddenException('El foro está bloqueado');
    throw new ForbiddenException('No perteneces a esta comunidad');
  }

  /** canReply dice a la web si debe ofrecer el formulario de respuesta (la API lo comprueba igual al responder). */
  async getTopic(viewer: Viewer, topicId: string): Promise<Topic & { canReply: boolean }> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    return { ...topic, canReply: resolver.can('forum.reply', { topic }) };
  }

  async listPosts(viewer: Viewer, topicId: string, page: PageOptions): Promise<Post[]> {
    await this.getTopic(viewer, topicId);
    return listPosts(this.pool, viewer.communityId, topicId, page);
  }

  async createPost(viewer: Viewer, topicId: string, input: CreatePostInput): Promise<Post> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    requirePermission(resolver.can('forum.reply', { topic }), 'No tienes permiso para responder aquí');
    const result = await createPost(this.pool, viewer.communityId, { topicId, authorId: viewer.userId, ...input });
    if (result.ok) return result.post;
    if (result.reason === 'topic_not_found') throw new NotFoundException('El tema no existe');
    if (result.reason === 'topic_locked') throw new ForbiddenException('El tema está cerrado');
    if (result.reason === 'forum_locked') throw new ForbiddenException('El foro está bloqueado');
    throw new ForbiddenException('No perteneces a esta comunidad');
  }
}

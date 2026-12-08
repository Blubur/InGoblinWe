import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { canSeeField, loadAudience, loadProfileLayout } from './profile-visibility';
import {
  createCategory,
  createForum,
  createPost,
  createTopic,
  deleteCategory,
  deleteForum,
  deleteTopic,
  findForum,
  findPostContext,
  findTopic,
  listCategories,
  listForums,
  listPosts,
  listTopics,
  listRecentTopics,
  type RecentTopic,
  listUnlistedTopicIds,
  countContentByAuthor,
  createProfileField,
  deleteProfileField,
  listBlockedTopicIds,
  listProfileFieldValues,
  listProfileFields,
  setProfileFieldValues,
  updateProfileField,
  createProfileSection,
  deleteProfileSection,
  findProfileSection,
  listProfileSections,
  reorderProfileSections,
  setProfileSectionText,
  updateProfileSection,
  REPEATABLE_SECTION_KINDS,
  type ProfileSection,
  type ProfileSectionChanges,
  type ProfileSectionInput,
  type ProfileField,
  type ProfileFieldInput,
  type ProfileFieldValue,
  createCharacter,
  deleteCharacter,
  findCharacter,
  listCharactersOf,
  listCommunityCharacterNames,
  updateCharacter,
  MAX_CHARACTERS,
  type Character,
  type CharacterInput,
  type SaveCharacterResult,
  createTopicPrefix,
  deleteTopicPrefix,
  findPoll,
  findTopicPrefix,
  listTopicPrefixes,
  updateTopicPrefix,
  votePoll,
  type Poll,
  type TopicPrefix,
  countUnreadNotifications,
  createNotifications,
  findPostAuthorIds,
  isSubscribedToTopic,
  listCommunityMembers,
  listNotifications,
  listTopicSubscriberIds,
  loadResolver,
  markAllNotificationsRead,
  markNotificationRead,
  mergeTopics,
  moveTopic,
  splitTopic,
  subscribeToTopic,
  unsubscribeFromTopic,
  type NewNotification,
  type Notification,
  findFirstUnreadPostId,
  findPostPosition,
  listPostRevisions,
  listUnreadTopicIds,
  markAllRead,
  markTopicRead,
  type PostRevision,
  updateTopic,
  softDeletePost,
  updateCategory,
  updateForum,
  updatePostBody,
  type AccessResolver,
  type Category,
  type Forum,
  type PageOptions,
  type Pool,
  type Post,
  type Topic,
} from '@goblins/database';
import { getModerationSettings, logModeration } from '@goblins/database';
import { filterHtml, filterText } from './word-filter';
import { ranksFor } from '../economy/ranks';
import { findCharacterIdByNumber, listShortIds } from '@goblins/database';
import { awardPostPoints, revokePostPoints, getEconomySettings, getDiceSettings, insertDiceRolls, listDiceRollsForPosts, type DiceRoll, type NewDiceRoll } from '@goblins/database';
import { describeRoll, parseNotation, rollTerms, type RollResult } from './dice';
import type {
  CreateCategoryInput,
  CreateForumInput,
  CreatePostInput,
  CreateTopicInput,
  UpdateCategoryInput,
  UpdateForumInput,
  UpdatePostInput,
  UpdateTopicInput,
} from './schemas';
import { cleanPostHtml, htmlToText, mentionedUserIds, quotedPostIds, withoutQuotes } from './post-html';
import { FIELD_ICONS, validateFieldValues } from './profile-values';
import { hasCommunityPermission, requireEntry, requirePermission, requireCanParticipate, resolverFor, type Viewer } from './viewer';
import { LIMITS, RateLimiter } from '../common/rate-limit';

/** Mensaje tal como lo ve quien pregunta: con lo que puede hacer con él. */
/** Una tirada de dados de un mensaje, tal como la ve la web. */
export interface PostRoll {
  id: string;
  notation: string;
  reason: string;
  result: RollResult;
  total: number | null;
  /** Texto legible: «[4, 2] + 3 = 9». */
  detail: string;
  createdAt: Date;
}

export function rollView(roll: DiceRoll): PostRoll {
  const result = roll.result as RollResult;
  return {
    id: roll.id,
    notation: roll.notation,
    reason: roll.reason,
    result,
    total: roll.total,
    detail: describeRoll(result),
    createdAt: roll.createdAt,
  };
}

/**
 * canHide: quien mira modera el foro del mensaje y puede ocultarlo o volver a mostrarlo (solo en
 * los listados de mensajes). Un mensaje oculto (hiddenAt) llega vacío a quien no es su autor ni lo modera.
 */
export type PostView = Post & { canEdit: boolean; canDelete: boolean; canHide?: boolean; rolls?: PostRoll[] };

/** Tema tal como lo ve quien pregunta: si puede responder, fijarlo y cerrarlo, y cambiar su título. */
export type TopicView = Topic & { canReply: boolean; canLock: boolean; canEditTitle: boolean };

/**
 * Tema abierto (GET /topics/:id): además, cuántos mensajes tiene, el primero sin leer, si quien
 * mira lo sigue y si puede moverlo, dividirlo o unirlo (moderadores con forum.delete y administradores).
 */
export type TopicDetail = TopicView & {
  postCount: number;
  firstUnreadPostId: string | null;
  subscribed: boolean;
  canModerate: boolean;
};

/** Tema en el listado de un foro: si tiene mensajes sin leer para quien mira. */
export type TopicListItem = Topic & { unread: boolean };

/** Datos del miniperfil de los autores de una página de mensajes. */
export interface Miniprofiles {
  /** Por cuenta: mensajes y temas que quien mira puede abrir, y sus campos de cuenta. */
  users: Record<string, { posts: number; topics: number; fields: ProfileFieldValue[]; rank?: string }>;
  /** Por personaje: sus mensajes y sus campos de personaje. */
  characters: Record<string, { posts: number; fields: ProfileFieldValue[] }>;
}

export type DeletePostResult = { deleted: 'post'; post: PostView } | { deleted: 'topic'; forumId: string };

interface PostFacts {
  authorId: string | null;
  isFirst: boolean;
  isDeleted: boolean;
  locked: boolean;
  replyCount: number;
}

/**
 * Quién puede editar y borrar un mensaje:
 * - Editar: su autor mientras el tema y el foro estén abiertos; el administrador, siempre.
 * - Borrar: su autor con las mismas condiciones; quien tenga forum.delete (y el administrador),
 *   cualquiera. Borrar el primer mensaje borra el tema entero, así que el autor solo puede si el
 *   tema no tiene respuestas.
 * Un mensaje ya borrado no se edita ni se vuelve a borrar.
 */
function postRights(viewer: Viewer, moderator: boolean, facts: PostFacts): { canEdit: boolean; canDelete: boolean } {
  if (facts.isDeleted) return { canEdit: false, canDelete: false };
  const isAuthor = facts.authorId !== null && facts.authorId === viewer.userId;
  const authorMayChange = isAuthor && !facts.locked;
  return {
    canEdit: viewer.isAdmin || authorMayChange,
    canDelete: moderator || (authorMayChange && (!facts.isFirst || facts.replyCount === 0)),
  };
}

/**
 * El título lo cambian administradores y moderadores (forum.lock) siempre, y el autor del tema
 * mientras el tema y su foro estén abiertos.
 */
/** Limpia el HTML de un mensaje (400 si no queda nada). allowScripts: si quien escribe tiene post.scripts. */
function cleanBody(body: string, allowScripts: boolean): { body: string; hasScripts: boolean } {
  const clean = cleanPostHtml(body, allowScripts);
  if (clean.isEmpty) throw new BadRequestException('El mensaje está vacío');
  if (clean.html.length > 100_000) throw new BadRequestException('El mensaje es demasiado largo');
  return { body: clean.html, hasScripts: clean.hasScripts };
}

function topicView(viewer: Viewer, topic: Topic, resolver: AccessResolver, forumLocked: boolean): TopicView {
  const canLock = resolver.can('forum.lock', { topic });
  const isAuthor = topic.authorId !== null && topic.authorId === viewer.userId;
  return {
    ...topic,
    canReply: resolver.can('forum.reply', { topic }),
    canLock,
    canEditTitle: canLock || (isAuthor && !topic.isLocked && !forumLocked),
  };
}

function isModerator(viewer: Viewer, resolver: AccessResolver, topic: Topic): boolean {
  return viewer.isAdmin || resolver.can('forum.delete', { topic });
}

/**
 * Lógica del foro. Recibe siempre el Viewer (la comunidad la resolvió el middleware a partir del
 * host, nunca viene del cliente) y decide aquí qué puede hacer cada persona: administradores,
 * grupos y reglas de permiso se resuelven en el resolutor de @goblins/database.
 *
 * Lo que una persona no puede ver (secreto, o dentro de algo secreto) responde 404 igual que lo
 * que no existe; lo visible pero privado responde 403.
 */
export class ForumService {
  constructor(
    private readonly pool: Pool,
    /** Límites de intentos (sin él, no se limita: pruebas). */
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  /** Temas con actividad más reciente que quien mira puede abrir (para las plantillas). */
  async recentTopics(viewer: Viewer, limit = 10): Promise<RecentTopic[]> {
    const resolver = await resolverFor(this.pool, viewer);
    const excludeTopicIds = await listBlockedTopicIds(this.pool, viewer.communityId, resolver);
    return listRecentTopics(this.pool, viewer.communityId, { limit, excludeTopicIds });
  }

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

  async listTopics(viewer: Viewer, forumId: string, page: PageOptions & { prefixId?: string }): Promise<TopicListItem[]> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    if (!(await findForum(this.pool, viewer.communityId, forumId))) throw new NotFoundException('El foro no existe');
    const excludeTopicIds = await listUnlistedTopicIds(this.pool, viewer.communityId, resolver);
    const topics = await listTopics(this.pool, viewer.communityId, forumId, { ...page, excludeTopicIds });
    const unread = await listUnreadTopicIds(
      this.pool,
      viewer.communityId,
      viewer.userId,
      topics.map((topic) => topic.id),
    );
    return topics.map((topic) => ({ ...topic, unread: unread.has(topic.id) }));
  }

  // ---------- Suscripciones y avisos ----------

  /**
   * Tras publicar: quien escribe pasa a seguir el tema, y se avisa a quien sigue el tema, a quien
   * se menciona con @nombre y a quien se cita. Nunca a quien escribe ni a quien no puede leer el
   * tema. Si algo falla aquí, el mensaje ya está publicado: no se deshace por un aviso.
   */
  /**
   * Puntos por publicar (si la comunidad los tiene activos): los del foro o los generales, con el
   * mínimo de caracteres y el máximo diario. Una vez por mensaje. Si falla, el mensaje ya está
   * publicado: se registra y sigue.
   */
  private async awardPoints(viewer: Viewer, forumId: string, postId: string, kind: 'tema' | 'respuesta', html: string): Promise<void> {
    try {
      const settings = await getEconomySettings(this.pool, viewer.communityId);
      if (!settings.enabled) return;
      const rule = settings.forumRules.find((item) => item.forumId === forumId);
      const amount =
        kind === 'tema' ? (rule?.pointsPerTopic ?? settings.pointsPerTopic) : (rule?.pointsPerReply ?? settings.pointsPerReply);
      if (amount <= 0 || htmlToText(withoutQuotes(html)).trim().length < settings.minChars) return;
      await awardPostPoints(this.pool, viewer.communityId, { userId: viewer.userId, postId, kind, amount, dailyCap: settings.dailyCap });
    } catch (error) {
      console.error('No se pudieron dar los puntos del mensaje', postId, error);
    }
  }

  /** Mensajes (no borrados) de un tema, para quitar sus puntos antes de borrarlo. */
  private async topicPostIds(viewer: Viewer, topicId: string): Promise<string[]> {
    try {
      const result = await this.pool.query<{ id: string }>(
        'SELECT id FROM posts WHERE community_id = $1 AND topic_id = $2 AND deleted_at IS NULL',
        [viewer.communityId, topicId],
      );
      return result.rows.map((row) => row.id);
    } catch (error) {
      console.error('No se pudieron leer los mensajes del tema', topicId, error);
      return [];
    }
  }

  /**
   * Quita los puntos que dieron unos mensajes borrados (si los puntos están activos y la comunidad
   * lo tiene así). Como al darlos, un fallo no impide borrar: se registra y sigue.
   */
  private async revokePoints(viewer: Viewer, postIds: string[]): Promise<void> {
    if (postIds.length === 0) return;
    try {
      const settings = await getEconomySettings(this.pool, viewer.communityId);
      if (!settings.enabled || !settings.revokeOnDelete) return;
      await revokePostPoints(this.pool, viewer.communityId, postIds);
    } catch (error) {
      console.error('No se pudieron quitar los puntos de los mensajes borrados', postIds, error);
    }
  }

  private async afterNewPost(viewer: Viewer, topic: Topic, postId: string, html: string): Promise<void> {
    try {
      await subscribeToTopic(this.pool, viewer.communityId, viewer.userId, topic.id);
      const kinds = new Map<string, NewNotification['kind']>();
      const add = (userId: string, kind: NewNotification['kind']) => {
        const rank = { reply: 0, quote: 1, mention: 2 } as const;
        const current = kinds.get(userId);
        if (!current || rank[kind] > rank[current]) kinds.set(userId, kind);
      };
      for (const userId of await listTopicSubscriberIds(this.pool, viewer.communityId, topic.id)) add(userId, 'reply');
      for (const userId of await findPostAuthorIds(this.pool, viewer.communityId, quotedPostIds(html))) add(userId, 'quote');
      const members = await listCommunityMembers(this.pool, viewer.communityId);
      // @nombre vale con el nombre público de la cuenta y con el de cualquiera de sus personajes.
      const names = [...members, ...(await listCommunityCharacterNames(this.pool, viewer.communityId))];
      for (const userId of mentionedUserIds(htmlToText(withoutQuotes(html)), names)) add(userId, 'mention');
      kinds.delete(viewer.userId);

      const roles = new Map(members.map((member) => [member.userId, member.role]));
      const items: NewNotification[] = [];
      for (const [userId, kind] of kinds) {
        const role = roles.get(userId);
        if (!role) continue; // Ya no es miembro.
        const resolver = await loadResolver(this.pool, viewer.communityId, userId, role === 'admin');
        if (!resolver.topicAccess(topic)?.allowed) continue;
        items.push({ userId, kind, topicId: topic.id, postId, actorId: viewer.userId });
      }
      await createNotifications(this.pool, viewer.communityId, items);
    } catch (error) {
      console.error('[avisos] no se pudieron crear los avisos:', error instanceof Error ? error.message : error);
    }
  }

  async setSubscription(viewer: Viewer, topicId: string, subscribed: boolean): Promise<void> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    if (subscribed) await subscribeToTopic(this.pool, viewer.communityId, viewer.userId, topicId);
    else await unsubscribeFromTopic(this.pool, viewer.communityId, viewer.userId, topicId);
  }

  async listNotifications(viewer: Viewer, page: PageOptions): Promise<{ notifications: Notification[]; unread: number }> {
    const [notifications, unread] = await Promise.all([
      listNotifications(this.pool, viewer.communityId, viewer.userId, page),
      countUnreadNotifications(this.pool, viewer.communityId, viewer.userId),
    ]);
    return { notifications, unread };
  }

  async unreadNotifications(viewer: Viewer): Promise<number> {
    return countUnreadNotifications(this.pool, viewer.communityId, viewer.userId);
  }

  async markNotificationRead(viewer: Viewer, id: string): Promise<void> {
    if (!(await markNotificationRead(this.pool, viewer.communityId, viewer.userId, id))) {
      throw new NotFoundException('El aviso no existe');
    }
  }

  async markAllNotificationsRead(viewer: Viewer): Promise<void> {
    await markAllNotificationsRead(this.pool, viewer.communityId, viewer.userId);
  }

  // ---------- Moderación de temas: mover, dividir y unir ----------

  /** El tema, si quien mira puede verlo y moderarlo (forum.delete en el tema, o administrador). */
  private async moderatedTopic(viewer: Viewer, topicId: string, resolver: AccessResolver): Promise<Topic> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    requirePermission(isModerator(viewer, resolver, topic), 'Solo los moderadores pueden mover, dividir o unir temas');
    return topic;
  }

  /** Un foro de destino: hay que poder verlo y moderar en él. */
  private requireTargetForum(viewer: Viewer, resolver: AccessResolver, forumId: string): void {
    requireEntry(resolver.forumAccess(forumId), 'El foro de destino no existe');
    requirePermission(
      viewer.isAdmin || resolver.can('forum.delete', { forumId }),
      'No puedes mover temas a ese foro',
    );
  }

  async moveTopic(viewer: Viewer, topicId: string, forumId: string): Promise<Topic> {
    const resolver = await resolverFor(this.pool, viewer);
    await this.moderatedTopic(viewer, topicId, resolver);
    this.requireTargetForum(viewer, resolver, forumId);
    const moved = await moveTopic(this.pool, viewer.communityId, topicId, forumId);
    if (!moved) throw new NotFoundException('El tema o el foro no existe');
    await this.logAction(viewer, { actorId: viewer.userId, action: 'mover_tema', targetUserId: moved.authorId, topicId, details: moved.title });
    return moved;
  }

  async splitTopic(viewer: Viewer, topicId: string, input: { postIds: string[]; title: string; forumId?: string }): Promise<Topic> {
    const resolver = await resolverFor(this.pool, viewer);
    const topic = await this.moderatedTopic(viewer, topicId, resolver);
    const forumId = input.forumId ?? topic.forumId;
    if (forumId !== topic.forumId) this.requireTargetForum(viewer, resolver, forumId);
    const result = await splitTopic(this.pool, viewer.communityId, { topicId, postIds: input.postIds, title: input.title, forumId });
    if (result.ok) {
      await this.logAction(viewer, {
        actorId: viewer.userId,
        action: 'dividir_tema',
        topicId: result.topic.id,
        details: `${input.postIds.length} mensajes de «${topic.title}» a «${result.topic.title}»`,
      });
      return result.topic;
    }
    if (result.reason === 'invalid_posts') {
      throw new BadRequestException('Elige mensajes de este tema, sin el primero (para eso, mueve el tema entero)');
    }
    throw new NotFoundException(result.reason === 'forum_not_found' ? 'El foro no existe' : 'El tema no existe');
  }

  async mergeTopic(viewer: Viewer, sourceId: string, targetId: string): Promise<Topic> {
    if (sourceId === targetId) throw new BadRequestException('No se puede unir un tema consigo mismo');
    const resolver = await resolverFor(this.pool, viewer);
    await this.moderatedTopic(viewer, sourceId, resolver);
    await this.moderatedTopic(viewer, targetId, resolver);
    const source = await findTopic(this.pool, viewer.communityId, sourceId);
    const merged = await mergeTopics(this.pool, viewer.communityId, sourceId, targetId);
    if (!merged) throw new NotFoundException('El tema no existe');
    await this.logAction(viewer, { actorId: viewer.userId, action: 'unir_temas', topicId: targetId, details: `«${source?.title ?? 'tema'}» dentro de «${merged.title}»` });
    return merged;
  }

  // ---------- Personajes ----------

  /** Un personaje propio (de quien escribe, en esta comunidad); si no, 400. */
  private async requireOwnCharacter(viewer: Viewer, characterId: string): Promise<Character> {
    const character = await findCharacter(this.pool, viewer.communityId, characterId);
    if (!character || character.userId !== viewer.userId) throw new BadRequestException('Ese personaje no es tuyo');
    return character;
  }

  private characterResult(result: SaveCharacterResult): Character {
    if (result.ok) return result.character;
    if (result.reason === 'duplicate') throw new ConflictException('Ya hay un personaje con ese nombre en esta comunidad');
    if (result.reason === 'too_many') {
      throw new ConflictException(`Ya tienes ${MAX_CHARACTERS} personajes en esta comunidad: borra alguno antes`);
    }
    throw new NotFoundException('El personaje no existe');
  }

  /** Personajes de una persona en esta comunidad (por defecto, los propios). */
  /**
   * Nombres que se pueden mencionar con @ (para autocompletar): las cuentas activas y los
   * personajes de la comunidad, con la cuenta que lleva cada personaje.
   */
  async mentionNames(viewer: Viewer): Promise<{ name: string; kind: 'account' | 'character'; owner?: string }[]> {
    const members = await listCommunityMembers(this.pool, viewer.communityId);
    const owners = new Map(members.map((member) => [member.userId, member.displayName]));
    const characters = await listCommunityCharacterNames(this.pool, viewer.communityId);
    return [
      ...members.map((member) => ({ name: member.displayName, kind: 'account' as const })),
      ...characters
        .filter((character) => owners.has(character.userId))
        .map((character) => ({ name: character.displayName, kind: 'character' as const, owner: owners.get(character.userId)! })),
    ];
  }

  async listCharacters(viewer: Viewer, userId = viewer.userId): Promise<Character[]> {
    return listCharactersOf(this.pool, viewer.communityId, userId);
  }

  /** Por id o por número de personaje en la comunidad («12», de la dirección /pj12). */
  async getCharacter(viewer: Viewer, ref: string): Promise<Character> {
    const id = /^\d+$/.test(ref) ? await findCharacterIdByNumber(this.pool, viewer.communityId, Number(ref)) : ref;
    const character = id ? await findCharacter(this.pool, viewer.communityId, id) : null;
    if (!character) throw new NotFoundException('El personaje no existe');
    return character;
  }

  async createCharacter(viewer: Viewer, input: CharacterInput): Promise<Character> {
    return this.characterResult(await createCharacter(this.pool, viewer.communityId, viewer.userId, input));
  }

  /** Lo cambia su dueño (o un administrador, por si hay que corregir algo). */
  async updateCharacter(viewer: Viewer, id: string, changes: Partial<CharacterInput>): Promise<Character> {
    const character = await this.getCharacter(viewer, id);
    requirePermission(viewer.isAdmin || character.userId === viewer.userId, 'Ese personaje no es tuyo');
    return this.characterResult(await updateCharacter(this.pool, viewer.communityId, id, changes));
  }

  async deleteCharacter(viewer: Viewer, id: string): Promise<void> {
    const character = await this.getCharacter(viewer, id);
    requirePermission(viewer.isAdmin || character.userId === viewer.userId, 'Ese personaje no es tuyo');
    await deleteCharacter(this.pool, viewer.communityId, id);
  }

  // ---------- Campos de perfil personalizados ----------

  async listProfileFields(viewer: Viewer): Promise<ProfileField[]> {
    return listProfileFields(this.pool, viewer.communityId);
  }

  private fieldResult(result: { ok: true; field: ProfileField } | { ok: false; reason: 'duplicate' | 'not_found' | 'bad_section' }): ProfileField {
    if (result.ok) return result.field;
    if (result.reason === 'duplicate') throw new ConflictException('Ya hay un campo con ese nombre');
    if (result.reason === 'bad_section') throw new BadRequestException('Esa sección no existe');
    throw new NotFoundException('El campo no existe');
  }

  private checkIcon(icon: string | undefined): void {
    if (icon && !(FIELD_ICONS as readonly string[]).includes(icon)) throw new BadRequestException('Ese icono no está disponible');
  }

  /** Los campos los crea y cambia el administrador de la comunidad. */
  async createProfileField(viewer: Viewer, input: ProfileFieldInput): Promise<ProfileField> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'profile_fields.manage'), 'No tienes permiso para gestionar los campos de perfil');
    this.checkIcon(input.icon);
    if (input.appliesTo === 'account') await this.checkFieldSection(viewer, input.sectionId);
    const field = {
      ...input,
      options: input.kind === 'select' ? input.options : [],
      icon: input.kind === 'icon_link' ? (input.icon || 'link') : '',
    };
    return this.fieldResult(await createProfileField(this.pool, viewer.communityId, field));
  }

  async updateProfileField(
    viewer: Viewer,
    id: string,
    changes: { name?: string; options?: string[]; icon?: string; showInMiniprofile?: boolean; position?: number; sectionId?: string | null },
  ): Promise<ProfileField> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'profile_fields.manage'), 'No tienes permiso para gestionar los campos de perfil');
    this.checkIcon(changes.icon);
    await this.checkFieldSection(viewer, changes.sectionId);
    return this.fieldResult(await updateProfileField(this.pool, viewer.communityId, id, changes));
  }

  async deleteProfileField(viewer: Viewer, id: string): Promise<void> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'profile_fields.manage'), 'No tienes permiso para gestionar los campos de perfil');
    if (!(await deleteProfileField(this.pool, viewer.communityId, id))) throw new NotFoundException('El campo no existe');
  }

  /** Un campo de la cuenta solo puede ir en una sección de campos. */
  private async checkFieldSection(viewer: Viewer, sectionId: string | null | undefined): Promise<void> {
    if (!sectionId) return;
    const section = await findProfileSection(this.pool, viewer.communityId, sectionId);
    if (!section) throw new BadRequestException('Esa sección no existe');
    if (section.kind !== 'fields') throw new BadRequestException('Los campos solo pueden ir en una sección de campos');
  }

  // ---------- Secciones del perfil (las decide quien gestiona los campos de perfil) ----------

  private async requireProfileManager(viewer: Viewer): Promise<void> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'profile_fields.manage'), 'No tienes permiso para configurar el perfil');
  }

  async listProfileSections(viewer: Viewer): Promise<ProfileSection[]> {
    await this.requireProfileManager(viewer);
    return listProfileSections(this.pool, viewer.communityId);
  }

  /** Los ajustes que tienen sentido para cada tipo (los demás se descartan). */
  private sectionSettings(kind: ProfileSection['kind'], settings: ProfileSection['settings'] | undefined): ProfileSection['settings'] | undefined {
    if (!settings) return undefined;
    if (kind === 'recent') return { limit: settings.limit ?? 5, show: settings.show ?? 'both' };
    if (kind === 'text') return settings.placeholder ? { placeholder: settings.placeholder } : {};
    return {};
  }

  async createProfileSection(viewer: Viewer, input: ProfileSectionInput): Promise<ProfileSection> {
    await this.requireProfileManager(viewer);
    const result = await createProfileSection(this.pool, viewer.communityId, {
      ...input,
      settings: this.sectionSettings(input.kind, input.settings ?? {}),
    });
    if (result.ok) return result.section;
    throw new ConflictException(
      REPEATABLE_SECTION_KINDS.includes(input.kind) ? 'No se pudo crear la sección' : 'El perfil ya tiene una sección de ese tipo',
    );
  }

  async updateProfileSection(viewer: Viewer, id: string, changes: ProfileSectionChanges): Promise<ProfileSection> {
    await this.requireProfileManager(viewer);
    const current = await findProfileSection(this.pool, viewer.communityId, id);
    if (!current) throw new NotFoundException('Esa sección no existe');
    const visibility = changes.visibility ?? current.visibility;
    const groups = changes.groupIds ?? current.groupIds;
    if (visibility === 'groups' && groups.length === 0) throw new BadRequestException('Elige al menos un grupo');
    const settings = changes.settings ? this.sectionSettings(current.kind, { ...current.settings, ...changes.settings }) : undefined;
    const section = await updateProfileSection(this.pool, viewer.communityId, id, { ...changes, settings });
    if (!section) throw new NotFoundException('Esa sección no existe');
    return section;
  }

  /** Borra una sección: sus textos se pierden y sus campos pasan a la primera sección de campos. */
  async deleteProfileSection(viewer: Viewer, id: string): Promise<void> {
    await this.requireProfileManager(viewer);
    if (!(await deleteProfileSection(this.pool, viewer.communityId, id))) throw new NotFoundException('Esa sección no existe');
  }

  async reorderProfileSections(viewer: Viewer, ids: string[]): Promise<ProfileSection[]> {
    await this.requireProfileManager(viewer);
    return reorderProfileSections(this.pool, viewer.communityId, ids);
  }

  /** Lo que quien pregunta escribe en una sección de texto libre de su perfil (HTML sin scripts). */
  async setMyProfileText(viewer: Viewer, sectionId: string, body: string): Promise<{ body: string }> {
    requireCanParticipate(viewer);
    const section = await findProfileSection(this.pool, viewer.communityId, sectionId);
    if (!section || section.kind !== 'text') throw new NotFoundException('Esa sección de texto no existe');
    const clean = cleanPostHtml(body, false);
    const html = clean.isEmpty ? '' : clean.html;
    await setProfileSectionText(this.pool, viewer.communityId, sectionId, viewer.userId, html);
    return { body: html };
  }

  /** Valores de los campos de cuenta de quien pregunta (en esta comunidad). */
  async setMyFields(viewer: Viewer, input: Record<string, string>): Promise<ProfileFieldValue[]> {
    const fields = await listProfileFields(this.pool, viewer.communityId);
    const values = validateFieldValues(fields, 'account', input);
    await setProfileFieldValues(this.pool, viewer.communityId, { userId: viewer.userId }, values);
    return this.fieldValuesOf(viewer, { userId: viewer.userId });
  }

  /** Valores de los campos de un personaje: su dueño (o un administrador). */
  async setCharacterFields(viewer: Viewer, characterId: string, input: Record<string, string>): Promise<ProfileFieldValue[]> {
    const character = await this.getCharacter(viewer, characterId);
    requirePermission(viewer.isAdmin || character.userId === viewer.userId, 'Ese personaje no es tuyo');
    const fields = await listProfileFields(this.pool, viewer.communityId);
    const values = validateFieldValues(fields, 'character', input);
    await setProfileFieldValues(this.pool, viewer.communityId, { characterId }, values);
    return this.fieldValuesOf(viewer, { characterId });
  }

  /** Una página de mensajes con los miniperfiles de sus autores. */
  async listPostPage(viewer: Viewer, topicId: string, page: PageOptions): Promise<{ posts: PostView[]; profiles: Miniprofiles }> {
    const posts = await this.listPosts(viewer, topicId, page);
    return { posts, profiles: await this.miniprofiles(viewer, posts) };
  }

  async characterFieldValues(viewer: Viewer, characterId: string): Promise<ProfileFieldValue[]> {
    await this.getCharacter(viewer, characterId);
    return this.fieldValuesOf(viewer, { characterId });
  }

  /** Valores de los campos de una cuenta o un personaje; los de la cuenta, solo los que quien mira puede ver. */
  async fieldValuesOf(viewer: Viewer, owner: { userId: string } | { characterId: string }): Promise<ProfileFieldValue[]> {
    const rows = await listProfileFieldValues(this.pool, viewer.communityId, {
      userIds: 'userId' in owner ? [owner.userId] : [],
      characterIds: 'characterId' in owner ? [owner.characterId] : [],
    });
    const values = rows.map(({ fieldId, value }) => ({ fieldId, value }));
    if (!('userId' in owner) || owner.userId === viewer.userId || viewer.isAdmin || values.length === 0) return values;
    const [audience, layout] = await Promise.all([loadAudience(this.pool, viewer), loadProfileLayout(this.pool, viewer.communityId)]);
    return values.filter((value) => canSeeField(audience, layout, value.fieldId, owner.userId));
  }

  /**
   * Miniperfiles de los autores de unos mensajes: cuántos mensajes y temas tiene cada cuenta
   * (solo cuenta lo que quien mira puede abrir, como en el perfil), cuántos mensajes tiene cada
   * personaje y los valores de sus campos.
   */
  /** Números cortos (/u23, /pj12) de unos miembros y personajes de la comunidad, para los enlaces. */
  async shortIds(viewer: Viewer, ids: { userIds: string[]; characterIds: string[] }) {
    return listShortIds(this.pool, viewer.communityId, ids);
  }

  async miniprofiles(viewer: Viewer, posts: Post[]): Promise<Miniprofiles> {
    const userIds = [...new Set(posts.map((post) => post.authorId).filter((id): id is string => id !== null))];
    const characterIds = [...new Set(posts.map((post) => post.characterId).filter((id): id is string => id !== null))];
    const result: Miniprofiles = { users: {}, characters: {} };
    if (userIds.length === 0) return result;
    const resolver = await resolverFor(this.pool, viewer);
    const blocked = await listBlockedTopicIds(this.pool, viewer.communityId, resolver);
    const [counts, values, characterCounts] = await Promise.all([
      Promise.all(userIds.map((userId) => countContentByAuthor(this.pool, viewer.communityId, userId, blocked))),
      listProfileFieldValues(this.pool, viewer.communityId, { userIds, characterIds }),
      characterIds.length
        ? this.pool.query<{ characterId: string; posts: number }>(
            `SELECT character_id AS "characterId", count(*)::int AS posts FROM posts
              WHERE community_id = $1 AND character_id = ANY($2::uuid[]) AND deleted_at IS NULL
                AND topic_id <> ALL($3::uuid[])
              GROUP BY character_id`,
            [viewer.communityId, characterIds, blocked],
          )
        : Promise.resolve({ rows: [] as { characterId: string; posts: number }[] }),
    ]);
    const ranks = await ranksFor(this.pool, viewer.communityId, userIds).catch(() => new Map<string, string>());
    // Los campos de la cuenta se ven en el miniperfil solo si quien mira ve su sección del perfil.
    const [audience, layout] = values.some((row) => row.userId)
      ? await Promise.all([loadAudience(this.pool, viewer), loadProfileLayout(this.pool, viewer.communityId)])
      : [undefined, undefined];
    userIds.forEach((userId, i) => {
      const rank = ranks.get(userId);
      result.users[userId] = { posts: counts[i]!.posts, topics: counts[i]!.topics, fields: [], ...(rank ? { rank } : {}) };
    });
    for (const characterId of characterIds) result.characters[characterId] = { posts: 0, fields: [] };
    for (const row of characterCounts.rows) result.characters[row.characterId]!.posts = row.posts;
    for (const row of values) {
      const field = { fieldId: row.fieldId, value: row.value };
      if (row.userId && result.users[row.userId] && (!audience || !layout || canSeeField(audience, layout, row.fieldId, row.userId))) {
        result.users[row.userId]!.fields.push(field);
      }
      if (row.characterId && result.characters[row.characterId]) result.characters[row.characterId]!.fields.push(field);
    }
    return result;
  }

  // ---------- Prefijos ----------

  private async requirePrefix(viewer: Viewer, prefixId: string): Promise<TopicPrefix> {
    const prefix = await findTopicPrefix(this.pool, viewer.communityId, prefixId);
    if (!prefix) throw new BadRequestException('Ese prefijo no existe');
    return prefix;
  }

  async listPrefixes(viewer: Viewer): Promise<TopicPrefix[]> {
    return listTopicPrefixes(this.pool, viewer.communityId);
  }

  /** Los prefijos los gestionan los administradores de la comunidad. */
  async createPrefix(viewer: Viewer, input: { name: string; color?: string; position?: number }): Promise<TopicPrefix> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'prefixes.manage'), 'No tienes permiso para gestionar los prefijos');
    const result = await createTopicPrefix(this.pool, viewer.communityId, input);
    if (!result.ok) throw new ConflictException('Ya hay un prefijo con ese nombre');
    return result.prefix;
  }

  async updatePrefix(viewer: Viewer, id: string, changes: { name?: string; color?: string; position?: number }): Promise<TopicPrefix> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'prefixes.manage'), 'No tienes permiso para gestionar los prefijos');
    const result = await updateTopicPrefix(this.pool, viewer.communityId, id, changes);
    if (result.ok) return result.prefix;
    if (result.reason === 'duplicate') throw new ConflictException('Ya hay un prefijo con ese nombre');
    throw new NotFoundException('El prefijo no existe');
  }

  async deletePrefix(viewer: Viewer, id: string): Promise<void> {
    requirePermission(await hasCommunityPermission(this.pool, viewer, 'prefixes.manage'), 'No tienes permiso para gestionar los prefijos');
    if (!(await deleteTopicPrefix(this.pool, viewer.communityId, id))) throw new NotFoundException('El prefijo no existe');
  }

  // ---------- Encuestas ----------

  /**
   * La encuesta del tema (null si no tiene). Los resultados se ven después de votar o cuando la
   * encuesta se cierra. canVote: puede responder en el tema, el tema está abierto y aún no ha votado.
   */
  async getPoll(viewer: Viewer, topicId: string): Promise<(Poll & { canVote: boolean }) | null> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    const poll = await findPoll(this.pool, viewer.communityId, topicId, viewer.userId);
    if (!poll) return null;
    const locked = topic.isLocked || (await this.forumLocked(viewer, topic));
    const canVote = !poll.closed && !locked && poll.myVotes.length === 0 && resolver.can('forum.reply', { topic });
    return { ...poll, canVote };
  }

  async vote(viewer: Viewer, topicId: string, optionIds: string[]): Promise<Poll & { canVote: boolean }> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    requirePermission(resolver.can('forum.reply', { topic }), 'No puedes votar en este tema');
    if (topic.isLocked || (await this.forumLocked(viewer, topic))) throw new ForbiddenException('El tema está cerrado');
    const result = await votePoll(this.pool, viewer.communityId, topicId, viewer.userId, optionIds);
    if (!result.ok) {
      if (result.reason === 'no_poll') throw new NotFoundException('Este tema no tiene encuesta');
      if (result.reason === 'closed') throw new ForbiddenException('La encuesta está cerrada');
      if (result.reason === 'already_voted') throw new ConflictException('Ya has votado en esta encuesta');
      throw new BadRequestException('Las opciones elegidas no son válidas');
    }
    return (await this.getPoll(viewer, topicId))!;
  }

  // ---------- Leídos ----------

  /** Marca el tema como leído hasta ese mensaje (el último que la web ha mostrado). */
  async markRead(viewer: Viewer, topicId: string, postId: string): Promise<void> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    await markTopicRead(this.pool, viewer.communityId, viewer.userId, topicId, postId);
  }

  async markAllRead(viewer: Viewer): Promise<void> {
    await markAllRead(this.pool, viewer.communityId, viewer.userId);
  }

  /** Dónde está un mensaje (tema y cuántos tiene delante), para abrir su página desde un enlace. */
  async postPosition(viewer: Viewer, postId: string): Promise<{ topicId: string; index: number }> {
    const position = await findPostPosition(this.pool, viewer.communityId, postId);
    if (!position) throw new NotFoundException('El mensaje no existe');
    const topic = await findTopic(this.pool, viewer.communityId, position.topicId);
    if (!topic) throw new NotFoundException('El mensaje no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El mensaje no existe');
    return position;
  }

  /**
   * Versiones anteriores de un mensaje. Las ven su autor, los moderadores (forum.delete o
   * forum.lock) y los administradores.
   */
  async postRevisions(viewer: Viewer, postId: string): Promise<PostRevision[]> {
    const context = await findPostContext(this.pool, viewer.communityId, postId);
    if (!context) throw new NotFoundException('El mensaje no existe');
    const topic = await findTopic(this.pool, viewer.communityId, context.topicId);
    if (!topic) throw new NotFoundException('El mensaje no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El mensaje no existe');
    const isAuthor = context.authorId !== null && context.authorId === viewer.userId;
    requirePermission(
      isAuthor || isModerator(viewer, resolver, topic) || resolver.can('forum.lock', { topic }),
      'Solo el autor y los moderadores ven el historial de un mensaje',
    );
    return listPostRevisions(this.pool, viewer.communityId, postId);
  }

  /** Filtro de palabras de la comunidad sobre un mensaje (HTML) y, si lo hay, su título. */
  private async wordFilter(viewer: Viewer, html: string, title?: string): Promise<{ html: string; title?: string }> {
    const { wordFilter } = await getModerationSettings(this.pool, viewer.communityId);
    if (wordFilter.length === 0) return { html, title };
    const body = filterHtml(html, wordFilter);
    if (!body.ok) throw new BadRequestException(`El mensaje contiene una palabra no permitida en esta comunidad: «${body.word}»`);
    if (title === undefined) return { html: body.text };
    const heading = filterText(title, wordFilter);
    if (!heading.ok) throw new BadRequestException(`El título contiene una palabra no permitida en esta comunidad: «${heading.word}»`);
    return { html: body.text, title: heading.text };
  }

  /** Apunta una acción de moderación en el historial (si falla, la acción ya está hecha). */
  private async logAction(viewer: Viewer, entry: Parameters<typeof logModeration>[2]): Promise<void> {
    try {
      await logModeration(this.pool, viewer.communityId, entry);
    } catch (error) {
      console.error('No se pudo apuntar la acción de moderación', entry.action, error);
    }
  }

  /**
   * Valida y tira (en el servidor) los dados pedidos al publicar. Se hace antes de crear el
   * mensaje: si una tirada no vale, no se publica nada. Pide dice.roll en ese foro o tema.
   */
  private async prepareRolls(
    viewer: Viewer,
    allowed: boolean,
    rolls: { notation: string; reason: string }[] | undefined,
  ): Promise<NewDiceRoll[]> {
    if (!rolls || rolls.length === 0) return [];
    const settings = await getDiceSettings(this.pool, viewer.communityId);
    if (!settings.enabled) throw new ForbiddenException('Los dados están desactivados en esta comunidad');
    requirePermission(allowed, 'No tienes permiso para tirar dados aquí');
    if (rolls.length > settings.maxRollsPerPost) {
      throw new BadRequestException(`Como mucho ${settings.maxRollsPerPost} tiradas por mensaje`);
    }
    return rolls.map((roll, index) => {
      const parsed = parseNotation(roll.notation, settings.customDice, { maxDice: settings.maxDicePerRoll });
      if (!parsed.ok) throw new BadRequestException(rolls.length > 1 ? `Tirada ${index + 1}: ${parsed.error}` : parsed.error);
      const result = rollTerms(parsed.terms);
      return { notation: parsed.notation, reason: roll.reason, result, total: result.total };
    });
  }

  private async saveRolls(viewer: Viewer, post: Post, rolls: NewDiceRoll[]): Promise<PostRoll[]> {
    if (rolls.length === 0) return [];
    const saved = await insertDiceRolls(
      this.pool,
      viewer.communityId,
      { postId: post.id, topicId: post.topicId, userId: viewer.userId, characterId: post.characterId },
      rolls,
    );
    return saved.map(rollView);
  }

  async createTopic(
    viewer: Viewer,
    forumId: string,
    input: CreateTopicInput,
  ): Promise<{ topic: Topic; post: Post & { rolls?: PostRoll[] } }> {
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.forumAccess(forumId), 'El foro no existe');
    requirePermission(resolver.can('forum.create_topic', { forumId }), 'No tienes permiso para crear temas aquí');
    requireCanParticipate(viewer);
    await this.limiter.hit(`temas:${viewer.communityId}:${viewer.userId}`, LIMITS.topics);
    const rolls = await this.prepareRolls(viewer, resolver.can('dice.roll', { forumId }), input.rolls);
    const clean = cleanBody(input.body, resolver.can('post.scripts', { forumId }));
    const filtered = await this.wordFilter(viewer, clean.body, input.title);
    clean.body = filtered.html;
    input = { ...input, title: filtered.title ?? input.title };
    if (input.prefixId) await this.requirePrefix(viewer, input.prefixId);
    if (input.characterId) await this.requireOwnCharacter(viewer, input.characterId);
    const result = await createTopic(this.pool, viewer.communityId, {
      forumId,
      authorId: viewer.userId,
      title: input.title,
      ...clean,
      prefixId: input.prefixId ?? null,
      characterId: input.characterId ?? null,
      poll: input.poll
        ? {
            question: input.poll.question,
            options: input.poll.options,
            multiple: input.poll.multiple,
            closesAt: input.poll.closesAt ?? null,
          }
        : undefined,
    });
    if (result.ok) {
      const savedRolls = await this.saveRolls(viewer, result.post, rolls);
      await markTopicRead(this.pool, viewer.communityId, viewer.userId, result.topic.id, result.post.id);
      await this.awardPoints(viewer, forumId, result.post.id, 'tema', clean.body);
      await this.afterNewPost(viewer, result.topic, result.post.id, clean.body);
      return { topic: result.topic, post: { ...result.post, rolls: savedRolls } };
    }
    if (result.reason === 'forum_not_found') throw new NotFoundException('El foro no existe');
    if (result.reason === 'forum_locked') throw new ForbiddenException('El foro está bloqueado');
    throw new ForbiddenException('No perteneces a esta comunidad');
  }

  /**
   * canReply dice a la web si debe ofrecer el formulario de respuesta y canLock si debe ofrecer
   * fijar y cerrar (la API lo vuelve a comprobar en cada caso).
   */
  async getTopic(viewer: Viewer, topicId: string): Promise<TopicDetail> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    const [forumLocked, firstUnreadPostId, subscribed] = await Promise.all([
      this.forumLocked(viewer, topic),
      findFirstUnreadPostId(this.pool, viewer.communityId, viewer.userId, topicId),
      isSubscribedToTopic(this.pool, viewer.communityId, viewer.userId, topicId),
    ]);
    // reply_count no baja al borrar (queda el hueco), así que el total de mensajes es reply_count + 1.
    return {
      ...topicView(viewer, topic, resolver, forumLocked),
      postCount: topic.replyCount + 1,
      firstUnreadPostId,
      subscribed,
      canModerate: isModerator(viewer, resolver, topic),
    };
  }

  private async forumLocked(viewer: Viewer, topic: Topic): Promise<boolean> {
    return (await findForum(this.pool, viewer.communityId, topic.forumId))?.isLocked ?? false;
  }

  /**
   * Cambiar un tema. Fijar/desfijar y cerrar/abrir: administradores y moderadores (forum.lock).
   * El título: además, su autor mientras el tema y el foro estén abiertos.
   */
  async updateTopic(viewer: Viewer, topicId: string, changes: UpdateTopicInput): Promise<TopicView> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    const forumLocked = await this.forumLocked(viewer, topic);
    const rights = topicView(viewer, topic, resolver, forumLocked);
    if (changes.isPinned !== undefined || changes.isLocked !== undefined) {
      requirePermission(rights.canLock, 'No tienes permiso para fijar ni cerrar temas');
    }
    if ((changes.title !== undefined || changes.prefixId !== undefined) && !rights.canEditTitle) {
      const isAuthor = topic.authorId !== null && topic.authorId === viewer.userId;
      throw new ForbiddenException(
        isAuthor ? 'El tema está cerrado: ya no se puede cambiar el título' : 'Solo puedes cambiar el título de tus temas',
      );
    }
    if (changes.prefixId) await this.requirePrefix(viewer, changes.prefixId);
    if (changes.title !== undefined) {
      const { wordFilter } = await getModerationSettings(this.pool, viewer.communityId);
      const heading = filterText(changes.title, wordFilter);
      if (!heading.ok) throw new BadRequestException(`El título contiene una palabra no permitida en esta comunidad: «${heading.word}»`);
      changes = { ...changes, title: heading.text };
    }
    const updated = await updateTopic(this.pool, viewer.communityId, topicId, changes);
    if (!updated) throw new NotFoundException('El tema no existe');
    const actions: string[] = [];
    if (changes.isLocked !== undefined && changes.isLocked !== topic.isLocked) actions.push(changes.isLocked ? 'cerrar_tema' : 'abrir_tema');
    if (changes.isPinned !== undefined && changes.isPinned !== topic.isPinned) actions.push(changes.isPinned ? 'fijar_tema' : 'desfijar_tema');
    for (const action of actions) {
      await this.logAction(viewer, { actorId: viewer.userId, action, targetUserId: topic.authorId, topicId, details: topic.title });
    }
    return topicView(viewer, updated, resolver, forumLocked);
  }

  async listPosts(viewer: Viewer, topicId: string, page: PageOptions): Promise<PostView[]> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    const [posts, forum] = await Promise.all([
      listPosts(this.pool, viewer.communityId, topicId, page),
      findForum(this.pool, viewer.communityId, topic.forumId),
    ]);
    const rolls = await listDiceRollsForPosts(
      this.pool,
      viewer.communityId,
      posts.filter((post) => post.deletedAt === null).map((post) => post.id),
    );
    const moderator = isModerator(viewer, resolver, topic);
    const locked = topic.isLocked || (forum?.isLocked ?? false);
    return posts.map((post) => {
      // Oculto por moderación: solo lo leen su autor y quien modera el foro; el resto ve un hueco.
      const masked = post.hiddenAt !== null && !moderator && post.authorId !== viewer.userId;
      return {
        ...post,
        ...(masked ? { body: '', hasScripts: false, signature: '' } : {}),
        ...(moderator && post.deletedAt === null ? { canHide: true } : {}),
        rolls: masked ? [] : (rolls.get(post.id) ?? []).map(rollView),
        ...postRights(viewer, moderator, {
          authorId: post.authorId,
          isFirst: post.isFirst,
          isDeleted: post.deletedAt !== null,
          locked,
          replyCount: topic.replyCount,
        }),
      };
    });
  }

  /** Busca el mensaje y su tema, comprueba que quien pregunta puede verlo y calcula sus derechos. */
  private async postForChange(viewer: Viewer, postId: string) {
    const context = await findPostContext(this.pool, viewer.communityId, postId);
    if (!context) throw new NotFoundException('El mensaje no existe');
    const topic = await findTopic(this.pool, viewer.communityId, context.topicId);
    if (!topic) throw new NotFoundException('El mensaje no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El mensaje no existe');
    if (context.isDeleted) throw new ConflictException('El mensaje ya está borrado');
    const moderator = isModerator(viewer, resolver, topic);
    const facts: PostFacts = {
      authorId: context.authorId,
      isFirst: context.isFirst,
      isDeleted: false,
      locked: context.topicLocked || context.forumLocked,
      replyCount: topic.replyCount,
    };
    const isAuthor = context.authorId !== null && context.authorId === viewer.userId;
    return { context, topic, resolver, moderator, facts, isAuthor, rights: postRights(viewer, moderator, facts) };
  }

  async editPost(viewer: Viewer, postId: string, input: UpdatePostInput): Promise<PostView> {
    const { topic, resolver, moderator, facts, isAuthor, rights } = await this.postForChange(viewer, postId);
    if (!rights.canEdit) {
      if (isAuthor && facts.locked) throw new ForbiddenException('El tema está cerrado: ya no se puede editar');
      throw new ForbiddenException('Solo puedes editar tus propios mensajes');
    }
    const clean = cleanBody(input.body, resolver.can('post.scripts', { topic }));
    clean.body = (await this.wordFilter(viewer, clean.body)).html;
    if (input.characterId !== undefined) {
      requirePermission(isAuthor, 'Solo el autor puede cambiar el personaje de un mensaje');
      if (input.characterId) await this.requireOwnCharacter(viewer, input.characterId);
    }
    const post = await updatePostBody(
      this.pool,
      viewer.communityId,
      postId,
      clean.body,
      clean.hasScripts,
      viewer.userId,
      input.characterId,
    );
    if (!post) throw new ConflictException('El mensaje ya está borrado');
    // Las tiradas no cambian al editar: se devuelven las que ya tenía.
    const rolls = (await listDiceRollsForPosts(this.pool, viewer.communityId, [postId])).get(postId) ?? [];
    return { ...post, ...postRights(viewer, moderator, { ...facts, isDeleted: false }), rolls: rolls.map(rollView) };
  }

  async deletePost(viewer: Viewer, postId: string): Promise<DeletePostResult> {
    const { context, topic, moderator, facts, isAuthor, rights } = await this.postForChange(viewer, postId);
    if (!rights.canDelete) {
      if (isAuthor && facts.locked) throw new ForbiddenException('El tema está cerrado: ya no se puede borrar');
      if (isAuthor && context.isFirst) {
        throw new ForbiddenException('El tema tiene respuestas: solo un moderador puede borrarlo');
      }
      throw new ForbiddenException('Solo puedes borrar tus propios mensajes');
    }
    if (context.isFirst) {
      // Los puntos de todo el tema se quitan antes de borrarlo (después ya no se sabe qué mensajes tenía).
      const postIds = await this.topicPostIds(viewer, topic.id);
      await deleteTopic(this.pool, viewer.communityId, topic.id);
      await this.revokePoints(viewer, postIds);
      if (!isAuthor) {
        await this.logAction(viewer, { actorId: viewer.userId, action: 'borrar_tema', targetUserId: context.authorId, topicId: topic.id, details: topic.title });
      }
      return { deleted: 'topic', forumId: topic.forumId };
    }
    const post = await softDeletePost(this.pool, viewer.communityId, postId);
    if (!post) throw new ConflictException('El mensaje ya está borrado');
    await this.revokePoints(viewer, [postId]);
    if (!isAuthor) {
      await this.logAction(viewer, { actorId: viewer.userId, action: 'borrar_mensaje', targetUserId: context.authorId, topicId: topic.id, postId, details: topic.title });
    }
    return { deleted: 'post', post: { ...post, canEdit: false, canDelete: false } };
  }

  async createPost(viewer: Viewer, topicId: string, input: CreatePostInput): Promise<PostView> {
    const topic = await findTopic(this.pool, viewer.communityId, topicId);
    if (!topic) throw new NotFoundException('El tema no existe');
    const resolver = await resolverFor(this.pool, viewer);
    requireEntry(resolver.topicAccess(topic), 'El tema no existe');
    requirePermission(resolver.can('forum.reply', { topic }), 'No tienes permiso para responder aquí');
    requireCanParticipate(viewer);
    await this.limiter.hit(`mensajes:${viewer.communityId}:${viewer.userId}`, LIMITS.posts);
    const rolls = await this.prepareRolls(viewer, resolver.can('dice.roll', { topic }), input.rolls);
    const clean = cleanBody(input.body, resolver.can('post.scripts', { topic }));
    clean.body = (await this.wordFilter(viewer, clean.body)).html;
    if (input.characterId) await this.requireOwnCharacter(viewer, input.characterId);
    const result = await createPost(this.pool, viewer.communityId, {
      topicId,
      authorId: viewer.userId,
      ...clean,
      characterId: input.characterId ?? null,
    });
    if (result.ok) {
      const savedRolls = await this.saveRolls(viewer, result.post, rolls);
      await markTopicRead(this.pool, viewer.communityId, viewer.userId, topicId, result.post.id);
      await this.awardPoints(viewer, topic.forumId, result.post.id, 'respuesta', clean.body);
      await this.afterNewPost(viewer, topic, result.post.id, clean.body);
      const rights = postRights(viewer, isModerator(viewer, resolver, topic), {
        authorId: result.post.authorId,
        isFirst: result.post.isFirst,
        isDeleted: false,
        locked: false,
        replyCount: topic.replyCount + 1,
      });
      return { ...result.post, ...rights, rolls: savedRolls };
    }
    if (result.reason === 'topic_not_found') throw new NotFoundException('El tema no existe');
    if (result.reason === 'topic_locked') throw new ForbiddenException('El tema está cerrado');
    if (result.reason === 'forum_locked') throw new ForbiddenException('El foro está bloqueado');
    throw new ForbiddenException('No perteneces a esta comunidad');
  }
}

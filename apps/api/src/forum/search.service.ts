import { NotFoundException } from '@nestjs/common';
import {
  listBlockedTopicIds,
  listForums,
  searchCommunity,
  type Pool,
  type SearchKind,
  type SearchOrder,
  type SearchResult,
} from '@goblins/database';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import { resolverFor, type Viewer } from './viewer';

export interface SearchQuery {
  q: string;
  tipo?: SearchKind;
  orden?: SearchOrder;
  /** Foro (con sus subforos). */
  foro?: string;
  /** Nombre de la cuenta o del personaje que escribió. */
  autor?: string;
  limit?: number;
  offset?: number;
}

/**
 * Búsqueda en los temas y mensajes de la comunidad. Solo encuentra lo que quien busca puede leer:
 * nada de foros sin acceso, temas privados o secretos que no le corresponden, ni mensajes borrados
 * u ocultos por moderación.
 */
export class SearchService {
  constructor(
    private readonly pool: Pool,
    private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {}

  async search(viewer: Viewer, query: SearchQuery): Promise<SearchResult> {
    await this.limiter.hit(`busquedas:${viewer.communityId}:${viewer.userId}`, LIMITS.searches);
    const resolver = await resolverFor(this.pool, viewer);
    let forumIds: string[] | null = null;
    if (query.foro) {
      const access = resolver.forumAccess(query.foro);
      if (!access?.allowed) throw new NotFoundException('El foro no existe');
      const forums = await listForums(this.pool, viewer.communityId);
      // El foro y todos sus subforos, a cualquier nivel.
      forumIds = [query.foro];
      for (let i = 0; i < forumIds.length; i++) {
        for (const forum of forums) if (forum.parentForumId === forumIds[i] && !forumIds.includes(forum.id)) forumIds.push(forum.id);
      }
    }
    const excludeTopicIds = await listBlockedTopicIds(this.pool, viewer.communityId, resolver);
    return searchCommunity(this.pool, viewer.communityId, {
      query: query.q,
      kind: query.tipo ?? 'mensajes',
      order: query.orden ?? 'relevancia',
      excludeTopicIds,
      forumIds,
      authorName: query.autor || null,
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
    });
  }
}

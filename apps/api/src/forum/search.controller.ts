import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { SEARCH_KINDS, SEARCH_ORDERS } from '@goblins/database';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from './forum.controller';
import { SearchService } from './search.service';

/** GET /search?q=…&tipo=mensajes|temas|titulos&orden=relevancia|recientes&foro=…&autor=…&limit&offset */
export const searchSchema = z.object({
  q: z.string().trim().min(1, 'Escribe qué quieres buscar').max(200, 'La búsqueda admite como máximo 200 caracteres'),
  tipo: z.enum(SEARCH_KINDS, { message: `tipo debe ser: ${SEARCH_KINDS.join(', ')}` }).optional(),
  orden: z.enum(SEARCH_ORDERS, { message: `orden debe ser: ${SEARCH_ORDERS.join(', ')}` }).optional(),
  foro: z.uuid({ message: 'Foro no válido' }).optional(),
  autor: z.string().trim().max(64, 'El nombre admite como máximo 64 caracteres').optional(),
  limit: z.coerce.number().int().min(1, 'limit debe ser al menos 1').max(50, 'limit admite como máximo 50').optional(),
  offset: z.coerce.number().int().min(0, 'offset no puede ser negativo').max(10_000, 'offset admite como máximo 10000').optional(),
});

/** Búsqueda en temas y mensajes de la comunidad (lo que quien busca puede leer). */
@Controller('search')
export class SearchController {
  constructor(@Inject(SearchService) private readonly service: SearchService) {}

  @Get()
  async search(@Req() req: AuthRequest, @Query() query: unknown) {
    return { search: await this.service.search(requireViewer(req), parse(searchSchema, query)) };
  }
}

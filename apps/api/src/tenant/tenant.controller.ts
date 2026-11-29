import { Controller, Get, InternalServerErrorException, Req } from '@nestjs/common';
import type { TenantRequest } from './tenant';

/**
 * Dice a qué parte de Goblins va dirigida la petición, según el host. La web lo usa para decidir
 * qué mostrar en la portada: el estado de la plataforma o el foro de una comunidad. No exige
 * sesión y solo expone lo que ya es público en la dirección (nombre y identificador).
 */
@Controller('tenant')
export class TenantController {
  @Get()
  get(@Req() req: TenantRequest) {
    const tenant = req.tenant;
    if (!tenant) throw new InternalServerErrorException('Contexto de comunidad no resuelto');
    if (tenant.kind === 'platform') return { kind: 'platform' as const };
    return { kind: 'community' as const, community: { name: tenant.community.name, slug: tenant.community.slug } };
  }
}

import { Controller, Get, Inject, InternalServerErrorException, Req } from '@nestjs/common';
import { getActivePlatformBanner, type Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import type { MaintenanceRequest, MaintenanceState } from '../platform/maintenance.middleware';

/**
 * Dice a qué parte de Goblins va dirigida la petición, según el host. La web lo usa para decidir
 * qué mostrar en la portada: el estado de la plataforma o el foro de una comunidad. No exige
 * sesión y solo expone lo que ya es público en la dirección (nombre y identificador), más el
 * aviso global de la plataforma si el propietario lo tiene encendido y, con el modo mantenimiento
 * activo, su mensaje y si quien pide lo salta (cuentas propietarias).
 */
/** Lo que responde GET /tenant (en el panel central, banner y maintenance nunca vienen). */
export type TenantResponse =
  | { kind: 'platform'; banner?: undefined; maintenance?: undefined }
  | { kind: 'community'; community: { name: string; slug: string }; banner: string | null; maintenance?: MaintenanceState };

@Controller('tenant')
export class TenantController {
  constructor(@Inject(DB_POOL) private readonly pool: Pool) {}

  @Get()
  async get(@Req() req: MaintenanceRequest): Promise<TenantResponse> {
    const tenant = req.tenant;
    if (!tenant) throw new InternalServerErrorException('Contexto de comunidad no resuelto');
    if (tenant.kind === 'platform') return { kind: 'platform' as const };
    const banner = await getActivePlatformBanner(this.pool);
    return {
      kind: 'community' as const,
      community: { name: tenant.community.name, slug: tenant.community.slug },
      banner,
      ...(req.maintenance ? { maintenance: req.maintenance } : {}),
    };
  }
}

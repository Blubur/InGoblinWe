import { Controller, Get, Inject, NotFoundException, Query } from '@nestjs/common';
import type { AppConfig } from '@goblins/core';
import { findCommunityByHost, type Pool } from '@goblins/database';
import { APP_CONFIG, DB_POOL } from '../infra/tokens';
import { tlsAllowed } from './tls';

/**
 * GET /api/v1/health/tls?domain=foro.ejemplo.com → 200 si se le puede dar un certificado, 404 si
 * no. Va bajo /health para que no pase por la resolución de comunidad ni por el mantenimiento.
 */
@Controller('health/tls')
export class TlsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DB_POOL) private readonly pool: Pool,
  ) {}

  @Get()
  async check(@Query('domain') domain: unknown) {
    const allowed = await tlsAllowed(typeof domain === 'string' ? domain : undefined, {
      baseDomain: this.config.PLATFORM_BASE_DOMAIN,
      lookup: (host) => findCommunityByHost(this.pool, host),
    });
    if (!allowed) throw new NotFoundException('Ese dominio no es de esta instalación');
    return { ok: true };
  }
}

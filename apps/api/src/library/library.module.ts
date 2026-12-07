import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import type { RateLimiter } from '../common/rate-limit';
import { CustomizationService } from '../customization/customization.service';
import { ExtensionsService } from '../extensions/extensions.service';
import { LibraryController, LibraryPlatformController } from './library.controller';
import { LibraryService } from './library.service';

/**
 * Biblioteca comunitaria. Usa sus propias instancias de personalización y extensiones (solo para
 * exportar, importar e instalar, con los mismos permisos de siempre); no necesitan el foro.
 */
@Module({
  controllers: [LibraryController, LibraryPlatformController],
  providers: [
    {
      provide: LibraryService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) =>
        new LibraryService(pool, new CustomizationService(pool), new ExtensionsService(pool, limiter), limiter),
    },
  ],
})
export class LibraryModule {}

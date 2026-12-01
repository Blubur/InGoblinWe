import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import type { RateLimiter } from '../common/rate-limit';
import { ExtensionsController } from './extensions.controller';
import { ExtensionsService } from './extensions.service';

@Module({
  controllers: [ExtensionsController],
  providers: [
    {
      provide: ExtensionsService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new ExtensionsService(pool, limiter),
    },
  ],
})
export class ExtensionsModule {}

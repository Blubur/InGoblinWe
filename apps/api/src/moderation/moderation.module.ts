import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import type { RateLimiter } from '../common/rate-limit';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';

@Module({
  controllers: [ModerationController],
  providers: [
    {
      provide: ModerationService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new ModerationService(pool, limiter),
    },
  ],
})
export class ModerationModule {}

import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import type { RateLimiter } from '../common/rate-limit';
import { EconomyController } from './economy.controller';
import { EconomyService } from './economy.service';

@Module({
  controllers: [EconomyController],
  providers: [
    {
      provide: EconomyService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new EconomyService(pool, limiter),
    },
  ],
})
export class EconomyModule {}

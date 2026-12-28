import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import type { RateLimiter } from '../common/rate-limit';
import { EconomyController } from './economy.controller';
import { EconomyService } from './economy.service';
import { WheelController } from './wheel.controller';
import { WheelService } from './wheel.service';

@Module({
  controllers: [EconomyController, WheelController],
  providers: [
    {
      provide: EconomyService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new EconomyService(pool, limiter),
    },
    { provide: WheelService, inject: [DB_POOL], useFactory: (pool: Pool) => new WheelService(pool) },
  ],
})
export class EconomyModule {}

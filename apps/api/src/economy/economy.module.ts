import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { EconomyController } from './economy.controller';
import { EconomyService } from './economy.service';

@Module({
  controllers: [EconomyController],
  providers: [{ provide: EconomyService, inject: [DB_POOL], useFactory: (pool: Pool) => new EconomyService(pool) }],
})
export class EconomyModule {}

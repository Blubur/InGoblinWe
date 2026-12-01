import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { CustomizationController } from './customization.controller';
import { CustomizationService } from './customization.service';

@Module({
  controllers: [CustomizationController],
  providers: [
    {
      provide: CustomizationService,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new CustomizationService(pool),
    },
  ],
})
export class CustomizationModule {}

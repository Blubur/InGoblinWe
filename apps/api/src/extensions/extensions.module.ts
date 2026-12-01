import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { ExtensionsController } from './extensions.controller';
import { ExtensionsService } from './extensions.service';

@Module({
  controllers: [ExtensionsController],
  providers: [{ provide: ExtensionsService, inject: [DB_POOL], useFactory: (pool: Pool) => new ExtensionsService(pool) }],
})
export class ExtensionsModule {}

import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { ForumModule } from '../forum/forum.module';
import { ForumService } from '../forum/forum.service';
import { CustomizationController } from './customization.controller';
import { CustomizationService } from './customization.service';

@Module({
  imports: [ForumModule],
  controllers: [CustomizationController],
  providers: [
    {
      provide: CustomizationService,
      inject: [DB_POOL, ForumService],
      useFactory: (pool: Pool, forum: ForumService) => new CustomizationService(pool, forum),
    },
  ],
})
export class CustomizationModule {}

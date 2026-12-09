import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL, RATE_LIMITER } from '../infra/tokens';
import type { RateLimiter } from '../common/rate-limit';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import { DiceController } from './dice.controller';
import { DiceService } from './dice.service';
import { ForumController } from './forum.controller';
import { ForumService } from './forum.service';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  controllers: [ForumController, AccessController, MessagesController, DiceController, SearchController],
  providers: [
    {
      provide: ForumService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new ForumService(pool, limiter),
    },
    {
      provide: MessagesService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new MessagesService(pool, limiter),
    },
    {
      provide: SearchService,
      inject: [DB_POOL, RATE_LIMITER],
      useFactory: (pool: Pool, limiter: RateLimiter) => new SearchService(pool, limiter),
    },
    {
      provide: DiceService,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new DiceService(pool),
    },
    {
      provide: AccessService,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new AccessService(pool),
    },
  ],
  exports: [ForumService],
})
export class ForumModule {}

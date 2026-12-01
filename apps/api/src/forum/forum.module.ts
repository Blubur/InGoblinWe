import { Module } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import { DiceController } from './dice.controller';
import { DiceService } from './dice.service';
import { ForumController } from './forum.controller';
import { ForumService } from './forum.service';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

@Module({
  controllers: [ForumController, AccessController, MessagesController, DiceController],
  providers: [
    {
      provide: ForumService,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new ForumService(pool),
    },
    {
      provide: MessagesService,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new MessagesService(pool),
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

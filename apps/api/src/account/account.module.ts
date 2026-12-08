import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import type { Pool } from '@goblins/database';
import { Blocklist } from '../auth/blocklist';
import { PasswordHasher } from '../auth/password';
import { DB_POOL } from '../infra/tokens';
import { AccountController, DirectoryController, UsersController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [AuthModule],
  controllers: [AccountController, UsersController, DirectoryController],
  providers: [
    {
      provide: AccountService,
      inject: [DB_POOL, Blocklist],
      useFactory: (pool: Pool, blocklist: Blocklist) => new AccountService(pool, new PasswordHasher(), blocklist),
    },
  ],
})
export class AccountModule {}

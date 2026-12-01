import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import type { Pool } from '@goblins/database';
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
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new AccountService(pool, new PasswordHasher()),
    },
  ],
})
export class AccountModule {}

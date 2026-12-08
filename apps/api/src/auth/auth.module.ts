import { Module } from '@nestjs/common';
import type { AppConfig } from '@goblins/core';
import type { Pool } from '@goblins/database';
import { APP_CONFIG, DB_POOL, MAILER } from '../infra/tokens';
import { emailVerificationRequired, type Mailer } from '../mail/mailer';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Blocklist } from './blocklist';
import { PasswordHasher } from './password';

@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: Blocklist,
      inject: [DB_POOL],
      useFactory: (pool: Pool) => new Blocklist(pool),
    },
    {
      provide: AuthService,
      inject: [DB_POOL, APP_CONFIG, MAILER, Blocklist],
      useFactory: (pool: Pool, config: AppConfig, mailer: Mailer, blocklist: Blocklist) =>
        new AuthService(pool, new PasswordHasher(), {
          sessionTtlSeconds: config.SESSION_TTL_HOURS * 3600,
          requireEmailVerification: emailVerificationRequired(config, mailer),
          mailer,
          secureLinks: config.NODE_ENV === 'production',
          blocklist,
        }),
    },
  ],
  exports: [AuthService, Blocklist],
})
export class AuthModule {}

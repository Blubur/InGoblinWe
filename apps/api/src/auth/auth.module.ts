import { Module } from '@nestjs/common';
import type { AppConfig } from '@goblins/core';
import type { Pool } from '@goblins/database';
import { APP_CONFIG, DB_POOL, MAILER } from '../infra/tokens';
import { emailVerificationRequired, type Mailer } from '../mail/mailer';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordHasher } from './password';

@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: AuthService,
      inject: [DB_POOL, APP_CONFIG, MAILER],
      useFactory: (pool: Pool, config: AppConfig, mailer: Mailer) =>
        new AuthService(pool, new PasswordHasher(), {
          sessionTtlSeconds: config.SESSION_TTL_HOURS * 3600,
          requireEmailVerification: emailVerificationRequired(config, mailer),
          mailer,
          secureLinks: config.NODE_ENV === 'production',
        }),
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}

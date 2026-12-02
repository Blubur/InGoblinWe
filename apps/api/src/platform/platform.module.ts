import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import type { Pool } from '@goblins/database';
import { DB_POOL } from '../infra/tokens';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

@Module({
  imports: [AuthModule],
  controllers: [PlatformController],
  providers: [
    {
      provide: PlatformService,
      inject: [DB_POOL, AuthService],
      useFactory: (pool: Pool, auth: AuthService) => new PlatformService(pool, auth),
    },
  ],
})
export class PlatformModule {}

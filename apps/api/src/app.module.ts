import { Module } from '@nestjs/common';
import { AccountModule } from './account/account.module';
import { AuthModule } from './auth/auth.module';
import { CommunitiesModule } from './communities/communities.module';
import { ForumModule } from './forum/forum.module';
import { HealthController } from './health/health.controller';
import { InfraModule } from './infra/infra.module';
import { PlatformModule } from './platform/platform.module';

@Module({
  imports: [InfraModule, AuthModule, AccountModule, CommunitiesModule, PlatformModule, ForumModule],
  controllers: [HealthController],
})
export class AppModule {}

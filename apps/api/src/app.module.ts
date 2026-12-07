import { Module } from '@nestjs/common';
import { AccountModule } from './account/account.module';
import { AuthModule } from './auth/auth.module';
import { CommunitiesModule } from './communities/communities.module';
import { CustomizationModule } from './customization/customization.module';
import { EconomyModule } from './economy/economy.module';
import { ModerationModule } from './moderation/moderation.module';
import { ExtensionsModule } from './extensions/extensions.module';
import { ForumModule } from './forum/forum.module';
import { HealthController } from './health/health.controller';
import { TlsController } from './health/tls.controller';
import { OpenApiController } from './openapi/openapi.controller';
import { InfraModule } from './infra/infra.module';
import { LibraryModule } from './library/library.module';
import { PlatformModule } from './platform/platform.module';
import { TenantController } from './tenant/tenant.controller';

@Module({
  imports: [InfraModule, AuthModule, AccountModule, CommunitiesModule, PlatformModule, ForumModule, CustomizationModule, ExtensionsModule, EconomyModule, ModerationModule, LibraryModule],
  controllers: [HealthController, TlsController, OpenApiController, TenantController],
})
export class AppModule {}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { AppConfig } from '@goblins/core';
import type { AuthContext, AuthRequest } from '../auth/auth';
import { readCookie, sessionCookieName } from '../auth/session-cookie';
import { hashToken } from '../auth/tokens';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema, memberRefSchema, pageSchema } from '../forum/schemas';
import { APP_CONFIG, RATE_LIMITER } from '../infra/tokens';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import { AuthService } from '../auth/auth.service';
import { AccountService } from './account.service';
import {
  changeEmailSchema,
  changePasswordSchema,
  directorySchema,
  snippetSchema,
  twoFactorDisableSchema,
  twoFactorEnableSchema,
  twoFactorSetupSchema,
  updateProfileSchema,
  updateSnippetSchema,
} from './schemas';

/** Cualquier sesión válida, en el panel central o en una comunidad. */
function requireSession(req: AuthRequest): AuthContext {
  if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
  return req.auth;
}

/**
 * Mi cuenta. La cuenta es global, así que estas rutas valen en cualquier sitio donde haya
 * sesión. Siempre actúan sobre quien hace la petición: ningún id viene del cliente.
 */
@Controller('account')
export class AccountController {
  private readonly cookieName: string;

  constructor(
    @Inject(AccountService) private readonly account: AccountService,
    @Inject(APP_CONFIG) config: AppConfig,
    @Optional() @Inject(RATE_LIMITER) private readonly limiter: RateLimiter = new RateLimiter(null),
    @Optional() @Inject(AuthService) private readonly auth?: AuthService,
  ) {
    this.cookieName = sessionCookieName(config.NODE_ENV === 'production');
  }

  @Get()
  async get(@Req() req: AuthRequest) {
    return { account: await this.account.getAccount(requireSession(req).userId) };
  }

  @Patch('profile')
  async updateProfile(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireSession(req);
    return { account: await this.account.updateProfile(auth.userId, parse(updateProfileSchema, body)) };
  }

  @Put('password')
  @HttpCode(204)
  async changePassword(@Req() req: AuthRequest, @Body() body: unknown): Promise<void> {
    const auth = requireSession(req);
    const token = readCookie(req.headers.cookie, this.cookieName);
    if (!token) throw new UnauthorizedException('No has iniciado sesión');
    await this.limiter.hit(`cuenta:${auth.userId}`, LIMITS.accountChanges);
    await this.account.changePassword(auth.userId, hashToken(token), parse(changePasswordSchema, body));
  }

  @Put('email')
  async changeEmail(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireSession(req);
    const input = parse(changeEmailSchema, body);
    await this.limiter.hit(`cuenta:${auth.userId}`, LIMITS.accountChanges);
    const account = await this.account.changeEmail(auth.userId, input);
    // El correo nuevo queda sin confirmar: se envía el enlace (si la plataforma lo pide).
    if (this.auth?.verificationRequired && input.email !== auth.email) {
      await this.auth.sendVerification(auth.userId, {
        host: req.effectiveHost ?? req.headers.host,
        communityName: req.tenant?.kind === 'community' ? req.tenant.community.name : undefined,
      });
    }
    return { account };
  }

  // Verificación en dos pasos (TOTP): de la cuenta, así que vale en todas partes.

  @Get('two-factor')
  async twoFactor(@Req() req: AuthRequest) {
    return this.account.twoFactorStatus(requireSession(req).userId);
  }

  @Post('two-factor/setup')
  @HttpCode(200)
  async twoFactorSetup(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireSession(req);
    const { currentPassword } = parse(twoFactorSetupSchema, body);
    await this.limiter.hit(`cuenta:${auth.userId}`, LIMITS.accountChanges);
    return this.account.startTwoFactor(auth.userId, currentPassword);
  }

  @Post('two-factor/enable')
  @HttpCode(200)
  async twoFactorEnable(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireSession(req);
    const { code } = parse(twoFactorEnableSchema, body);
    await this.limiter.hit(`cuenta:2fa:${auth.userId}`, LIMITS.loginPerEmail);
    return this.account.enableTwoFactor(auth.userId, code);
  }

  @Post('two-factor/disable')
  @HttpCode(204)
  async twoFactorDisable(@Req() req: AuthRequest, @Body() body: unknown): Promise<void> {
    const auth = requireSession(req);
    const { currentPassword, code } = parse(twoFactorDisableSchema, body);
    await this.limiter.hit(`cuenta:${auth.userId}`, LIMITS.accountChanges);
    await this.account.disableTwoFactor(auth.userId, currentPassword, code);
  }

  // Biblioteca personal de códigos: la misma en todas las comunidades.

  @Get('snippets')
  async listSnippets(@Req() req: AuthRequest) {
    return { snippets: await this.account.listSnippets(requireSession(req).userId) };
  }

  @Post('snippets')
  async createSnippet(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireSession(req);
    return { snippet: await this.account.createSnippet(auth.userId, parse(snippetSchema, body)) };
  }

  @Patch('snippets/:id')
  async updateSnippet(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireSession(req);
    return { snippet: await this.account.updateSnippet(auth.userId, parse(idSchema, id), parse(updateSnippetSchema, body)) };
  }

  @Delete('snippets/:id')
  @HttpCode(204)
  async deleteSnippet(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.account.deleteSnippet(requireSession(req).userId, parse(idSchema, id));
  }
}

/**
 * Perfil público de un miembro, dentro de una comunidad. Quien mira debe ser miembro y la
 * persona consultada también (si no, 404). Las listas y los contadores solo incluyen lo que
 * quien mira puede abrir.
 */
@Controller('users')
export class UsersController {
  constructor(@Inject(AccountService) private readonly account: AccountService) {}

  @Get(':id')
  async profile(@Req() req: AuthRequest, @Param('id') id: string) {
    const viewer = requireViewer(req);
    const userId = await this.account.resolveMember(viewer, parse(memberRefSchema, id));
    return { profile: await this.account.getProfile(viewer, userId) };
  }

  @Get(':id/topics')
  async topics(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    const userId = await this.account.resolveMember(viewer, parse(memberRefSchema, id));
    return { topics: await this.account.listTopics(viewer, userId, parse(pageSchema, query)) };
  }

  @Get(':id/posts')
  async posts(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    const userId = await this.account.resolveMember(viewer, parse(memberRefSchema, id));
    return { posts: await this.account.listPosts(viewer, userId, parse(pageSchema, query)) };
  }
}


/** Directorio de miembros de la comunidad (memberlist): búsqueda, filtros, orden y paginación. */
@Controller('directory')
export class DirectoryController {
  constructor(@Inject(AccountService) private readonly account: AccountService) {}

  @Get()
  async list(@Req() req: AuthRequest, @Query() query: unknown) {
    const viewer = requireViewer(req);
    return this.account.directory(viewer, parse(directorySchema, query));
  }
}

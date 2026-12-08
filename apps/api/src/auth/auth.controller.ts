import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  InternalServerErrorException,
  Optional,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AppConfig } from '@goblins/core';
import { parse } from '../common/parse';
import { APP_CONFIG, RATE_LIMITER } from '../infra/tokens';
import { LIMITS, RateLimiter } from '../common/rate-limit';
import { clientIp } from './tenant-ip';
import { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema } from './schemas';
import type { Tenant } from '../tenant/tenant';
import type { AuthContext, AuthRequest } from './auth';
import { AuthService, type SessionResult } from './auth.service';
import { loginSchema, registerSchema } from './schemas';
import { readCookie, sessionCookieName, sessionCookieOptions } from './session-cookie';

function publicAuth(auth: AuthContext) {
  return {
    user: {
      id: auth.userId,
      email: auth.email,
      displayName: auth.displayName,
      avatarUrl: auth.avatarUrl,
      role: auth.role,
      canCreateCommunities: auth.canCreateCommunities,
    },
    csrfToken: auth.csrfToken,
    emailVerified: auth.emailVerified ?? true,
    mustVerifyEmail: auth.mustVerifyEmail ?? false,
    sanction: auth.sanction ?? null,
  };
}

@Controller('auth')
export class AuthController {
  private readonly production: boolean;
  private readonly cookieName: string;

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() @Inject(RATE_LIMITER) private readonly limiter: RateLimiter = new RateLimiter(null),
  ) {
    this.production = config.NODE_ENV === 'production';
    this.cookieName = sessionCookieName(this.production);
  }

  @Post('register')
  async register(@Req() req: AuthRequest, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    await this.limiter.hit(`registro:ip:${this.ip(req)}`, LIMITS.registerPerIp);
    const tenant = this.tenantOf(req);
    const result = await this.auth.register(tenant, parse(registerSchema, body), this.origin(req), { ip: this.ip(req) });
    return this.startSession(res, result, 201);
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: AuthRequest, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    // Una sesión anterior de este navegador se cierra: cada login estrena token.
    const input = parse(loginSchema, body);
    await this.limiter.hit(`login:ip:${this.ip(req)}`, LIMITS.loginPerIp);
    await this.limiter.hit(`login:email:${input.email}`, LIMITS.loginPerEmail);
    const previous = readCookie(req.headers.cookie, this.cookieName);
    if (previous) await this.auth.logout(previous);
    const result = await this.auth.login(this.tenantOf(req), input, { ip: this.ip(req) });
    return this.startSession(res, result, 200);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = readCookie(req.headers.cookie, this.cookieName);
    if (token) await this.auth.logout(token);
    res.clearCookie(this.cookieName, sessionCookieOptions(this.production, 0));
  }

  /** Confirmar el correo con el enlace recibido (no hace falta tener la sesión abierta). */
  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.limiter.hit(`verificar:ip:${this.ip(req)}`, LIMITS.verifyPerIp);
    await this.auth.verifyEmail(parse(verifyEmailSchema, body).token);
    return { verified: true };
  }

  /** Otro enlace para confirmar el correo (a la cuenta con la sesión abierta). */
  @Post('resend-verification')
  @HttpCode(200)
  async resendVerification(@Req() req: AuthRequest) {
    if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
    await this.limiter.hit(`verificar:reenvio:${req.auth.userId}`, LIMITS.resendVerification);
    return { status: await this.auth.sendVerification(req.auth.userId, this.origin(req)) };
  }

  /** «He olvidado mi contraseña»: la respuesta no dice si el correo tiene cuenta. */
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Req() req: AuthRequest, @Body() body: unknown) {
    const { email } = parse(forgotPasswordSchema, body);
    await this.limiter.hit(`restablecer:ip:${this.ip(req)}`, LIMITS.passwordResetPerIp);
    await this.limiter.hit(`restablecer:email:${email}`, LIMITS.passwordResetPerEmail);
    return { status: await this.auth.requestPasswordReset(email, this.origin(req), { ip: this.ip(req) }) };
  }

  /** Poner la contraseña nueva con el enlace recibido (no hace falta tener la sesión abierta). */
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Req() req: AuthRequest, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    await this.limiter.hit(`restablecer:uso:${this.ip(req)}`, LIMITS.verifyPerIp);
    const { token, password } = parse(resetPasswordSchema, body);
    await this.auth.resetPassword(token, password);
    // Todas las sesiones de la cuenta se han cerrado: también la de este navegador, si la había.
    res.clearCookie(this.cookieName, sessionCookieOptions(this.production, 0));
    return { reset: true };
  }

  @Get('me')
  me(@Req() req: AuthRequest) {
    if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
    return publicAuth(req.auth);
  }

  private ip(req: AuthRequest): string {
    return clientIp(req.headers, req.socket?.remoteAddress, this.config.PROXY_SHARED_SECRET);
  }

  /** Host al que llevan los enlaces de los correos: donde se hizo la petición. */
  private origin(req: AuthRequest) {
    return {
      host: req.effectiveHost ?? req.headers.host,
      communityName: req.tenant?.kind === 'community' ? req.tenant.community.name : undefined,
    };
  }

  private tenantOf(req: AuthRequest): Tenant {
    if (!req.tenant) throw new InternalServerErrorException('Contexto de comunidad no resuelto');
    return req.tenant;
  }

  private startSession(res: Response, result: SessionResult, status: number) {
    res.status(status);
    res.cookie(this.cookieName, result.token, sessionCookieOptions(this.production, this.config.SESSION_TTL_HOURS * 3600));
    return publicAuth(result.auth);
  }
}

import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { Response } from 'express';
import type { AppConfig } from '@goblins/core';
import type { AuthContext, AuthRequest } from '../auth/auth';
import { clientIp } from '../auth/tenant-ip';
import { APP_CONFIG } from '../infra/tokens';
import { parse } from '../common/parse';
import { PlatformService } from './platform.service';
import {
  addBlockSchema,
  auditLogQuery,
  blockIdSchema,
  changeUserEmailSchema,
  loginFailuresQuery,
  sendPasswordResetSchema,
  setBannerSchema,
  setMaintenanceSchema,
  setUserStatusSchema,
  updateUserSchema,
  userIdSchema,
} from './schemas';

/** Solo el propietario de la plataforma, y solo desde el panel central. */
export function requireOwner(req: AuthRequest): AuthContext {
  if (req.tenant?.kind !== 'platform') {
    throw new ForbiddenException('Esta operación solo está disponible en el panel central');
  }
  if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
  if (req.auth.role !== 'owner') throw new ForbiddenException('Solo el propietario de la plataforma puede hacer esto');
  return req.auth;
}

@Controller('platform')
export class PlatformController {
  constructor(
    @Inject(PlatformService) private readonly platform: PlatformService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig,
  ) {}

  /**
   * Descarga una copia de seguridad de toda la plataforma (.jsonl.gz). Se restaura con
   * `pnpm db:restore <archivo>` en una base de datos vacía (ver docs/copias-de-seguridad.md).
   */
  @Get('backup')
  async backup(@Req() req: AuthRequest, @Res() res: Response) {
    const auth = requireOwner(req);
    const { fileName, lines } = await this.platform.backup(auth.userId);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    try {
      await pipeline(Readable.from(lines), createGzip(), res);
    } catch (error) {
      // Ya se habían enviado las cabeceras: se corta la descarga (el archivo queda sin su línea
      // final y la restauración lo rechaza por incompleto).
      console.error('[copia] la copia de seguridad falló:', error instanceof Error ? error.message : error);
      res.destroy();
    }
  }

  @Get('users')
  async list(@Req() req: AuthRequest) {
    requireOwner(req);
    return { users: await this.platform.listUsers() };
  }

  /** Ficha de una cuenta: sus datos y las comunidades de las que es miembro. */
  @Get('users/:id')
  async detail(@Req() req: AuthRequest, @Param('id') id: string) {
    requireOwner(req);
    return this.platform.accountDetail(parse(userIdSchema, id));
  }

  @Patch('users/:id/promote')
  async promote(@Req() req: AuthRequest, @Param('id') id: string) {
    const auth = requireOwner(req);
    const user = await this.platform.promoteToOwner(parse(userIdSchema, id), auth.userId);
    return { user };
  }

  /** Enviar a una cuenta el enlace para restablecer su contraseña (y, si se pide, cerrar sus sesiones). */
  @Post('users/:id/password-reset')
  @HttpCode(200)
  async sendPasswordReset(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    const { closeSessions } = parse(sendPasswordResetSchema, body);
    return this.platform.sendPasswordReset(parse(userIdSchema, id), { closeSessions, host: req.effectiveHost ?? req.headers.host }, auth.userId);
  }

  /** Quitar la verificación en dos pasos de otra cuenta (si ha perdido el móvil). */
  @Delete('users/:id/two-factor')
  @HttpCode(204)
  async resetTwoFactor(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const auth = requireOwner(req);
    await this.platform.resetTwoFactor(parse(userIdSchema, id), auth.userId);
  }

  /** Cambiar el correo de otra cuenta (le llega un aviso a la dirección antigua). */
  @Patch('users/:id/email')
  async changeEmail(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    const { email } = parse(changeUserEmailSchema, body);
    return this.platform.changeEmail(parse(userIdSchema, id), email, auth.userId);
  }

  @Patch('users/:id')
  async update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    const { canCreateCommunities } = parse(updateUserSchema, body);
    const user = await this.platform.setCanCreateCommunities(parse(userIdSchema, id), canCreateCommunities, auth.userId);
    return { user };
  }

  @Patch('users/:id/status')
  async setStatus(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    const { status } = parse(setUserStatusSchema, body);
    const user = await this.platform.setStatus(parse(userIdSchema, id), status, auth.userId);
    return { user };
  }

  /** Escritorio del panel central: recuentos de toda la plataforma. */
  @Get('stats')
  async stats(@Req() req: AuthRequest) {
    requireOwner(req);
    return this.platform.stats();
  }

  /** Altas por semana (cuentas y comunidades), para el gráfico del escritorio. */
  @Get('growth')
  async growth(@Req() req: AuthRequest) {
    requireOwner(req);
    return { weeks: await this.platform.growth() };
  }

  /** Las comunidades con más actividad reciente. */
  @Get('active-communities')
  async activeCommunities(@Req() req: AuthRequest) {
    requireOwner(req);
    return { communities: await this.platform.activeCommunities() };
  }

  /** Aviso global: GET lo lee, PUT lo cambia. */
  @Get('banner')
  async getBanner(@Req() req: AuthRequest) {
    requireOwner(req);
    return this.platform.banner();
  }

  @Put('banner')
  async setBanner(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireOwner(req);
    return this.platform.setBanner(parse(setBannerSchema, body), auth.userId);
  }

  /** Modo mantenimiento: GET lo lee, PUT lo activa o lo apaga. */
  @Get('maintenance')
  async getMaintenance(@Req() req: AuthRequest) {
    requireOwner(req);
    return this.platform.maintenance();
  }

  @Put('maintenance')
  async setMaintenance(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireOwner(req);
    return this.platform.setMaintenance(parse(setMaintenanceSchema, body), auth.userId);
  }

  /** Lista negra de IPs y correos: no pueden registrarse ni iniciar sesión (salvo las cuentas propietarias). */
  @Get('blocklist')
  async blocklist(@Req() req: AuthRequest) {
    requireOwner(req);
    return { entries: await this.platform.listBlocks() };
  }

  @Post('blocklist')
  async addBlock(@Req() req: AuthRequest, @Body() body: unknown) {
    const auth = requireOwner(req);
    const ip = clientIp(req.headers ?? {}, req.socket?.remoteAddress, this.config?.PROXY_SHARED_SECRET);
    return { entry: await this.platform.addBlock(parse(addBlockSchema, body), auth.userId, ip) };
  }

  @Delete('blocklist/:id')
  @HttpCode(204)
  async removeBlock(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const auth = requireOwner(req);
    await this.platform.removeBlock(parse(blockIdSchema, id), auth.userId);
  }

  /** Inicios de sesión fallidos recientes: por IP, por correo y los últimos. */
  @Get('login-failures')
  async loginFailures(@Req() req: AuthRequest, @Query() query: unknown) {
    requireOwner(req);
    const { hours } = parse(loginFailuresQuery, query);
    return this.platform.loginFailures(hours);
  }

  /** Lo que ha hecho el propietario en el panel central, lo más reciente primero. */
  @Get('audit-log')
  async auditLog(@Req() req: AuthRequest, @Query() query: unknown) {
    requireOwner(req);
    const { before } = parse(auditLogQuery, query);
    return { entries: await this.platform.auditLog({ before }) };
  }
}

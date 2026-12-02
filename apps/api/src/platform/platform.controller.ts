import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthContext, AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { PlatformService } from './platform.service';
import { auditLogQuery, setUserStatusSchema, updateUserSchema, userIdSchema } from './schemas';

/** Solo el propietario de la plataforma, y solo desde el panel central. */
function requireOwner(req: AuthRequest): AuthContext {
  if (req.tenant?.kind !== 'platform') {
    throw new ForbiddenException('Esta operación solo está disponible en el panel central');
  }
  if (!req.auth) throw new UnauthorizedException('No has iniciado sesión');
  if (req.auth.role !== 'owner') throw new ForbiddenException('Solo el propietario de la plataforma puede hacer esto');
  return req.auth;
}

@Controller('platform')
export class PlatformController {
  constructor(@Inject(PlatformService) private readonly platform: PlatformService) {}

  @Get('users')
  async list(@Req() req: AuthRequest) {
    requireOwner(req);
    return { users: await this.platform.listUsers() };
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

  /** Lo que ha hecho el propietario en el panel central, lo más reciente primero. */
  @Get('audit-log')
  async auditLog(@Req() req: AuthRequest, @Query() query: unknown) {
    requireOwner(req);
    const { before } = parse(auditLogQuery, query);
    return { entries: await this.platform.auditLog({ before }) };
  }
}

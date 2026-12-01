import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { ExtensionsService } from './extensions.service';
import { EXTENSION_KEY } from './manifest';

const keySchema = z.string().regex(EXTENSION_KEY, 'Extensión no válida');

const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => value.enabled !== undefined || value.settings !== undefined, { message: 'Nada que cambiar' });

/** Extensiones de la comunidad. Gestionarlas: extensions.manage. Las activas: cualquier miembro. */
@Controller('extensions')
export class ExtensionsController {
  constructor(@Inject(ExtensionsService) private readonly service: ExtensionsService) {}

  @Get()
  async list(@Req() req: AuthRequest) {
    return this.service.list(requireViewer(req));
  }

  /** Lo que cargan las páginas del foro: las extensiones activas con sus scripts, CSS y ajustes. */
  @Get('active')
  async active(@Req() req: AuthRequest) {
    return { extensions: await this.service.active(requireViewer(req)) };
  }

  /** Revisa un paquete sin instalarlo (qué pide, qué cambia). */
  @Post('check')
  @HttpCode(200)
  async check(@Req() req: AuthRequest, @Body() body: unknown) {
    return { check: await this.service.check(requireViewer(req), body) };
  }

  /** Instala un paquete (desactivada); con ?actualizar=1, sustituye la instalada con el mismo id. */
  @Post()
  async install(@Req() req: AuthRequest, @Body() body: unknown, @Query('actualizar') update: unknown) {
    return this.service.install(requireViewer(req), body, update === '1');
  }

  @Patch(':key')
  async update(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { extension: await this.service.update(viewer, parse(keySchema, key), parse(updateSchema, body)) };
  }

  /** Guarda los archivos editados en el panel (el paquete completo; el id no cambia). */
  @Put(':key')
  async saveFiles(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown) {
    return this.service.saveFiles(requireViewer(req), parse(keySchema, key), body);
  }

  @Delete(':key')
  @HttpCode(204)
  async remove(@Req() req: AuthRequest, @Param('key') key: string): Promise<void> {
    await this.service.remove(requireViewer(req), parse(keySchema, key));
  }

  @Get(':key/export')
  async exportPackage(@Req() req: AuthRequest, @Param('key') key: string) {
    return this.service.exportPackage(requireViewer(req), parse(keySchema, key));
  }
}

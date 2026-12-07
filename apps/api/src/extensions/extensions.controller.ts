import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { ExtensionsService } from './extensions.service';
import { DATA_KEY, EXTENSION_KEY } from './manifest';

export const keySchema = z.string().regex(EXTENSION_KEY, 'Extensión no válida');

export const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => value.enabled !== undefined || value.settings !== undefined, { message: 'Nada que cambiar' });

export const dataKey = z.string().regex(DATA_KEY, 'Clave no válida: letras, números y _ . : - (hasta 100)');

export const dataQuerySchema = z.object({
  clave: dataKey.optional(),
  prefijo: z.string().max(100).regex(/^[A-Za-z0-9_.:-]*$/, 'Prefijo no válido').optional(),
  todos: z
    .enum(['1', '0'])
    .optional()
    .transform((value) => value === '1'),
});

export const setDataSchema = z.object({ clave: dataKey, valor: z.unknown() });
export const deleteDataSchema = z.object({ clave: dataKey });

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

  /** Borra todos los datos que ha guardado la extensión (gestión). */
  @Delete(':key/data/all')
  async clearData(@Req() req: AuthRequest, @Param('key') key: string) {
    return this.service.clearData(requireViewer(req), parse(keySchema, key));
  }

  // ---------- Datos que usan los scripts (a través de la página) ----------

  /** Datos de la comunidad: ?clave=x (un valor o null) o ?prefijo=x (lista). */
  @Get(':key/data')
  async communityData(@Req() req: AuthRequest, @Param('key') key: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    return { data: await this.service.communityData(viewer, parse(keySchema, key), parse(dataQuerySchema, query)) };
  }

  @Put(':key/data')
  @HttpCode(204)
  async setCommunityData(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown): Promise<void> {
    const { clave, valor } = parse(setDataSchema, body);
    await this.service.setCommunityData(requireViewer(req), parse(keySchema, key), clave, valor);
  }

  @Delete(':key/data')
  @HttpCode(204)
  async deleteCommunityData(@Req() req: AuthRequest, @Param('key') key: string, @Query() query: unknown): Promise<void> {
    await this.service.deleteCommunityData(requireViewer(req), parse(keySchema, key), parse(deleteDataSchema, query).clave);
  }

  /** Mis datos: ?clave=x, ?prefijo=x, o ?clave=x&todos=1 (esa clave de todos los miembros). */
  @Get(':key/member-data')
  async memberData(@Req() req: AuthRequest, @Param('key') key: string, @Query() query: unknown) {
    const viewer = requireViewer(req);
    return { data: await this.service.memberData(viewer, parse(keySchema, key), parse(dataQuerySchema, query)) };
  }

  @Put(':key/member-data')
  @HttpCode(204)
  async setMemberData(@Req() req: AuthRequest, @Param('key') key: string, @Body() body: unknown): Promise<void> {
    const { clave, valor } = parse(setDataSchema, body);
    await this.service.setMemberData(requireViewer(req), parse(keySchema, key), clave, valor);
  }

  @Delete(':key/member-data')
  @HttpCode(204)
  async deleteMemberData(@Req() req: AuthRequest, @Param('key') key: string, @Query() query: unknown): Promise<void> {
    await this.service.deleteMemberData(requireViewer(req), parse(keySchema, key), parse(deleteDataSchema, query).clave);
  }

  @Get(':key/export')
  async exportPackage(@Req() req: AuthRequest, @Param('key') key: string) {
    return this.service.exportPackage(requireViewer(req), parse(keySchema, key));
  }
}

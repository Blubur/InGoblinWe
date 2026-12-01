import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema } from '../forum/schemas';
import { CustomizationService } from './customization.service';
import {
  createEnvironmentSchema,
  createFileSchema,
  environmentQuerySchema,
  importSchema,
  moveFileSchema,
  pageSlugSchema,
  renameEnvironmentSchema,
  saveFileSchema,
  versionSchema,
} from './schemas';

/** Personalización de la comunidad (archivos e historial). Solo administradores de la comunidad. */
@Controller('customization')
export class CustomizationController {
  constructor(@Inject(CustomizationService) private readonly service: CustomizationService) {}

  // ---------- Entornos de pruebas ----------

  @Get('environments')
  async environments(@Req() req: AuthRequest) {
    return { environments: await this.service.environments(requireViewer(req)) };
  }

  @Post('environments')
  async createEnvironment(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { environment: await this.service.createEnvironment(viewer, parse(createEnvironmentSchema, body)) };
  }

  @Patch('environments/:id')
  async renameEnvironment(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { environment: await this.service.renameEnvironment(viewer, parse(idSchema, id), parse(renameEnvironmentSchema, body).name) };
  }

  @Delete('environments/:id')
  @HttpCode(204)
  async deleteEnvironment(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.service.deleteEnvironment(requireViewer(req), parse(idSchema, id));
  }

  // ---------- Archivos (?entorno=<id>; sin él, el principal) ----------

  @Get('files')
  async list(@Req() req: AuthRequest, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return this.service.list(viewer, parse(environmentQuerySchema, environment));
  }

  @Post('files')
  async create(@Req() req: AuthRequest, @Body() body: unknown, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return { file: await this.service.create(viewer, parse(createFileSchema, body), parse(environmentQuerySchema, environment)) };
  }

  @Get('export')
  async exportAll(@Req() req: AuthRequest, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return this.service.exportAll(viewer, parse(environmentQuerySchema, environment));
  }

  @Post('import')
  async importFiles(@Req() req: AuthRequest, @Body() body: unknown, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return this.service.importFiles(viewer, parse(importSchema, body).files, parse(environmentQuerySchema, environment));
  }

  /** Lo publicado, para las páginas del foro (cualquier miembro). */
  @Get('published')
  async published(@Req() req: AuthRequest) {
    return { site: await this.service.published(requireViewer(req)) };
  }

  /**
   * Lo publicado para login y registro: sin sesión, solo dentro de una comunidad. Nunca incluye el
   * JavaScript personalizado.
   */
  @Get('public')
  async publicSite(@Req() req: AuthRequest) {
    if (req.tenant?.kind !== 'community') throw new ForbiddenException('Solo dentro de una comunidad');
    return { site: await this.service.publicSite(req.tenant.community.id) };
  }

  /**
   * Una página propia publicada: GET /customization/page?nombre=normas (o guia/inicio). Con
   * vista-previa=1, la de los archivos sin publicar (solo administradores).
   */
  @Get('page')
  async page(
    @Req() req: AuthRequest,
    @Query('nombre') name: unknown,
    @Query('vista-previa') preview: unknown,
    @Query('entorno') environment: unknown,
  ) {
    const viewer = requireViewer(req);
    return {
      page: await this.service.page(viewer, parse(pageSlugSchema, name), preview === '1', parse(environmentQuerySchema, environment)),
    };
  }

  /** Variables integradas de las plantillas, con los datos que puede ver quien pregunta. */
  @Get('context')
  async context(@Req() req: AuthRequest) {
    const viewer = requireViewer(req);
    const communityName = req.tenant?.kind === 'community' ? req.tenant.community.name : '';
    const user = { id: viewer.userId, displayName: req.auth?.displayName ?? '', avatarUrl: req.auth?.avatarUrl ?? '' };
    return { context: await this.service.context(viewer, { communityName, user }) };
  }

  /** Compilar sin publicar: errores o el resultado para la vista previa. */
  @Get('preview')
  async preview(@Req() req: AuthRequest, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return this.service.preview(viewer, parse(environmentQuerySchema, environment));
  }

  @Post('publish')
  async publish(@Req() req: AuthRequest, @Query('entorno') environment: unknown) {
    const viewer = requireViewer(req);
    return this.service.publish(viewer, parse(environmentQuerySchema, environment));
  }

  @Post('unpublish')
  @HttpCode(204)
  async unpublish(@Req() req: AuthRequest): Promise<void> {
    await this.service.unpublish(requireViewer(req));
  }

  @Get('publications')
  async publications(@Req() req: AuthRequest) {
    return { publications: await this.service.publications(requireViewer(req)) };
  }

  @Post('publications/:id/activate')
  @HttpCode(204)
  async activate(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.service.activate(requireViewer(req), parse(idSchema, id));
  }

  @Get('files/:id')
  async get(@Req() req: AuthRequest, @Param('id') id: string) {
    return { file: await this.service.get(requireViewer(req), parse(idSchema, id)) };
  }

  @Put('files/:id')
  async save(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { file: await this.service.save(viewer, parse(idSchema, id), parse(saveFileSchema, body)) };
  }

  @Patch('files/:id')
  async move(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { file: await this.service.move(viewer, parse(idSchema, id), parse(moveFileSchema, body).path) };
  }

  @Post('files/:id/duplicate')
  async duplicate(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { file: await this.service.duplicate(viewer, parse(idSchema, id), parse(moveFileSchema, body).path) };
  }

  @Delete('files/:id')
  @HttpCode(204)
  async remove(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.service.remove(requireViewer(req), parse(idSchema, id));
  }

  @Post('files/:id/original')
  async resetToOriginal(@Req() req: AuthRequest, @Param('id') id: string) {
    return { file: await this.service.resetToOriginal(requireViewer(req), parse(idSchema, id)) };
  }

  @Get('files/:id/versions')
  async versions(@Req() req: AuthRequest, @Param('id') id: string) {
    return { versions: await this.service.versions(requireViewer(req), parse(idSchema, id)) };
  }

  @Get('files/:id/versions/:version')
  async version(@Req() req: AuthRequest, @Param('id') id: string, @Param('version') version: string) {
    const viewer = requireViewer(req);
    return await this.service.version(viewer, parse(idSchema, id), parse(versionSchema, version));
  }

  @Post('files/:id/versions/:version/restore')
  async restore(@Req() req: AuthRequest, @Param('id') id: string, @Param('version') version: string) {
    const viewer = requireViewer(req);
    return { file: await this.service.restore(viewer, parse(idSchema, id), parse(versionSchema, version)) };
  }
}

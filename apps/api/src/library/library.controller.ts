import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema } from '../forum/schemas';
import { requireOwner } from '../platform/platform.controller';
import { LibraryService } from './library.service';
import {
  addVersionSchema,
  authorStatusSchema,
  catalogQuerySchema,
  diffQuerySchema,
  featuredSchema,
  installSchema,
  ownerListSchema,
  ownerStatusSchema,
  publishSchema,
  reportSchema,
  reportStatusSchema,
  resourceMetaSchema,
  reviewSchema,
  versionNumberSchema,
} from './schemas';

/**
 * Biblioteca comunitaria vista desde una comunidad: explorar, publicar, instalar y actualizar.
 * Para quien gestiona la personalización o las extensiones de esa comunidad.
 */
@Controller('library')
export class LibraryController {
  constructor(@Inject(LibraryService) private readonly library: LibraryService) {}

  /** Catálogo: ?tipo=tema|plantillas|extension&buscar=&orden=recientes|populares|nombre&destacados=1&pagina=1 */
  @Get()
  async catalog(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.library.catalog(requireViewer(req), parse(catalogQuerySchema, query));
  }

  @Get('mine')
  async mine(@Req() req: AuthRequest) {
    return { resources: await this.library.mine(requireViewer(req)) };
  }

  @Get('installed')
  async installed(@Req() req: AuthRequest) {
    return { installs: await this.library.installed(requireViewer(req)) };
  }

  @Post()
  async publish(@Req() req: AuthRequest, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.library.publish(viewer, parse(publishSchema, body));
  }

  @Get(':id')
  async detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.library.detail(requireViewer(req), parse(idSchema, id));
  }

  @Put(':id')
  async updateMeta(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { resource: await this.library.updateMeta(viewer, parse(idSchema, id), parse(resourceMetaSchema, body)) };
  }

  @Patch(':id/status')
  async setStatus(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { resource: await this.library.setStatus(viewer, parse(idSchema, id), parse(authorStatusSchema, body).status) };
  }

  @Post(':id/versions')
  async addVersion(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { version: await this.library.addVersion(viewer, parse(idSchema, id), parse(addVersionSchema, body)) };
  }

  /** Archivos de una versión (?version=n; sin ella, la última aprobada) con el formato de exportar. */
  @Get(':id/download')
  async download(@Req() req: AuthRequest, @Param('id') id: string, @Query('version') version: unknown) {
    const viewer = requireViewer(req);
    return this.library.download(viewer, parse(idSchema, id), parse(versionNumberSchema, version));
  }

  /** Compara dos versiones: ?desde=n&hasta=m (sin hasta, la última; sin desde, la anterior). */
  @Get(':id/diff')
  async diff(@Req() req: AuthRequest, @Param('id') id: string, @Query() query: unknown) {
    return { diff: await this.library.diff(requireViewer(req), parse(idSchema, id), parse(diffQuerySchema, query)) };
  }

  @Post(':id/install')
  async install(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.library.install(viewer, parse(idSchema, id), parse(installSchema, body ?? {}));
  }

  @Get(':id/update')
  async updateCheck(@Req() req: AuthRequest, @Param('id') id: string) {
    return { check: await this.library.updateCheck(requireViewer(req), parse(idSchema, id)) };
  }

  @Post(':id/update')
  async update(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.library.update(requireViewer(req), parse(idSchema, id));
  }

  @Delete(':id/install')
  @HttpCode(204)
  async forget(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.library.forget(requireViewer(req), parse(idSchema, id));
  }

  @Post(':id/report')
  @HttpCode(204)
  async report(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const viewer = requireViewer(req);
    await this.library.report(viewer, parse(idSchema, id), parse(reportSchema, body).reason);
  }
}

/** La biblioteca desde el panel central: revisar, bloquear, destacar y atender reportes. */
@Controller('platform/library')
export class LibraryPlatformController {
  constructor(@Inject(LibraryService) private readonly library: LibraryService) {}

  @Get('pending')
  async pending(@Req() req: AuthRequest) {
    requireOwner(req);
    return { versions: await this.library.ownerPending() };
  }

  @Get('versions/:id')
  async version(@Req() req: AuthRequest, @Param('id') id: string) {
    requireOwner(req);
    return this.library.ownerVersion(parse(idSchema, id));
  }

  /** Lo que cambia respecto a la última versión aprobada anterior. */
  @Get('versions/:id/diff')
  async versionDiff(@Req() req: AuthRequest, @Param('id') id: string) {
    requireOwner(req);
    return { diff: await this.library.ownerVersionDiff(parse(idSchema, id)) };
  }

  @Post('versions/:id/review')
  async review(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    return { version: await this.library.ownerReview(parse(idSchema, id), parse(reviewSchema, body), auth.userId) };
  }

  @Get('resources')
  async resources(@Req() req: AuthRequest, @Query() query: unknown) {
    requireOwner(req);
    return { resources: await this.library.ownerResources(parse(ownerListSchema, query)) };
  }

  @Patch('resources/:id/status')
  async setStatus(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    return { resource: await this.library.ownerSetStatus(parse(idSchema, id), parse(ownerStatusSchema, body).status, auth.userId) };
  }

  @Patch('resources/:id/featured')
  async setFeatured(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const auth = requireOwner(req);
    return { resource: await this.library.ownerSetFeatured(parse(idSchema, id), parse(featuredSchema, body).featured, auth.userId) };
  }

  @Get('reports')
  async reports(@Req() req: AuthRequest, @Query('estado') status: unknown) {
    requireOwner(req);
    return { reports: await this.library.ownerReports(parse(reportStatusSchema, status)) };
  }

  @Post('reports/:id/close')
  @HttpCode(204)
  async closeReport(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    const auth = requireOwner(req);
    await this.library.ownerCloseReport(parse(idSchema, id), auth.userId);
  }
}

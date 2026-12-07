import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema } from '../forum/schemas';
import { ModerationService } from './moderation.service';

export const settingsSchema = z.object({
  reportReasons: z
    .array(
      z.object({
        clave: z.string().regex(/^[a-z0-9_]{1,40}$/, 'Clave del motivo: minúsculas, números y _ (hasta 40)'),
        etiqueta: z.string().trim().min(1, 'Pon un texto para cada motivo').max(80, 'Máximo 80 caracteres'),
      }),
    )
    .min(1, 'Deja al menos un motivo de reporte')
    .max(20, 'Como mucho 20 motivos'),
  wordFilter: z
    .array(
      z.object({
        palabra: z.string().trim().min(1, 'Las palabras del filtro no pueden estar vacías').max(60, 'Máximo 60 caracteres por palabra'),
        accion: z.enum(['censurar', 'bloquear']),
      }),
    )
    .max(500, 'Como mucho 500 palabras'),
  /** Reportes con los que un mensaje se oculta solo (null: nunca). Si falta, se conserva. */
  autoHideThreshold: z.number().int().min(1, 'Al menos 1 reporte').max(50, 'Como mucho 50 reportes').nullable().optional(),
  notifyModerators: z.boolean().optional(),
});

export const reportSchema = z.object({
  reason: z.string().min(1).max(40),
  comment: z.string().trim().max(1000, 'Máximo 1000 caracteres').default(''),
});

export const reportsQuery = z.object({
  estado: z.enum(['abierto', 'resuelto', 'descartado']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const closeSchema = z.object({
  status: z.enum(['resuelto', 'descartado']),
  note: z.string().trim().max(1000, 'Máximo 1000 caracteres').default(''),
});

export const sanctionSchema = z.object({
  userId: idSchema,
  kind: z.enum(['silencio', 'expulsion', 'advertencia']),
  reason: z.string().trim().max(500, 'Máximo 500 caracteres').default(''),
  /** Horas que dura (null: para siempre). En las advertencias no cuenta. */
  hours: z.number().int().min(1).max(24 * 365 * 10).nullable(),
});

export const pageQuery = z.object({
  usuario: z.uuid({ message: 'Persona no válida' }).optional(),
  vigentes: z
    .enum(['1', '0'])
    .optional()
    .transform((value) => value === '1'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Moderación: reportes, mensajes ocultos, sanciones, filtro de palabras e historial. */
@Controller('moderation')
export class ModerationController {
  constructor(@Inject(ModerationService) private readonly service: ModerationService) {}

  @Get('summary')
  async summary(@Req() req: AuthRequest) {
    return this.service.summary(requireViewer(req));
  }

  @Get('settings')
  async settings(@Req() req: AuthRequest) {
    return { settings: await this.service.settings(requireViewer(req)) };
  }

  @Put('settings')
  async saveSettings(@Req() req: AuthRequest, @Body() body: unknown) {
    return { settings: await this.service.saveSettings(requireViewer(req), parse(settingsSchema, body)) };
  }

  /** Reportar un mensaje. */
  @Post('posts/:postId/report')
  async report(@Req() req: AuthRequest, @Param('postId') postId: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.service.report(viewer, parse(idSchema, postId), parse(reportSchema, body));
  }

  /** Reportar el perfil de un miembro. */
  @Post('users/:userId/report')
  async reportProfile(@Req() req: AuthRequest, @Param('userId') userId: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.service.reportProfile(viewer, parse(idSchema, userId), parse(reportSchema, body));
  }

  /** Reportar un mensaje privado (de una conversación en la que se participa). */
  @Post('private-messages/:messageId/report')
  async reportPrivateMessage(@Req() req: AuthRequest, @Param('messageId') messageId: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.service.reportPrivateMessage(viewer, parse(idSchema, messageId), parse(reportSchema, body));
  }

  /** Ocultar un mensaje del foro (moderadores de su foro). */
  @Post('posts/:postId/hide')
  @HttpCode(200)
  async hidePost(@Req() req: AuthRequest, @Param('postId') postId: string) {
    return this.service.setHidden(requireViewer(req), parse(idSchema, postId), true);
  }

  /** Volver a mostrar un mensaje oculto. */
  @Post('posts/:postId/unhide')
  @HttpCode(200)
  async unhidePost(@Req() req: AuthRequest, @Param('postId') postId: string) {
    return this.service.setHidden(requireViewer(req), parse(idSchema, postId), false);
  }

  @Get('reports')
  async reports(@Req() req: AuthRequest, @Query() query: unknown) {
    const { estado, limit, offset } = parse(reportsQuery, query);
    return { reports: await this.service.reports(requireViewer(req), { status: estado, limit, offset }) };
  }

  @Post('reports/:id/close')
  @HttpCode(200)
  async closeReport(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { report: await this.service.closeReport(viewer, parse(idSchema, id), parse(closeSchema, body)) };
  }

  @Get('sanctions')
  async sanctions(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuario, vigentes, limit, offset } = parse(pageQuery, query);
    return { sanctions: await this.service.sanctions(requireViewer(req), { userId: usuario, activeOnly: vigentes, limit, offset }) };
  }

  @Post('sanctions')
  async sanction(@Req() req: AuthRequest, @Body() body: unknown) {
    return { sanction: await this.service.sanction(requireViewer(req), parse(sanctionSchema, body)) };
  }

  @Delete('sanctions/:id')
  async revokeSanction(@Req() req: AuthRequest, @Param('id') id: string) {
    return { sanction: await this.service.revokeSanction(requireViewer(req), parse(idSchema, id)) };
  }

  @Get('log')
  async log(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuario, limit, offset } = parse(pageQuery, query);
    return { entries: await this.service.log(requireViewer(req), { userId: usuario, limit, offset }) };
  }
}

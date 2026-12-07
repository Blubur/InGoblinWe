import { Body, Controller, Get, Inject, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { CUSTOM_DIE_NAME } from './dice';
import { DiceService } from './dice.service';
import { requireViewer } from './forum.controller';

export const customDieSchema = z.object({
  nombre: z.string().regex(CUSTOM_DIE_NAME, 'Nombre del dado: minúsculas, números y _ (hasta 20)'),
  etiqueta: z.string().trim().min(1, 'Pon una etiqueta').max(40, 'Máximo 40 caracteres'),
  caras: z
    .array(z.string().trim().min(1, 'Las caras no pueden estar vacías').max(30, 'Máximo 30 caracteres por cara'))
    .min(2, 'Un dado necesita al menos 2 caras')
    .max(100, 'Como mucho 100 caras'),
});

export const settingsSchema = z.object({
  enabled: z.boolean(),
  maxRollsPerPost: z.number().int().min(1).max(20),
  maxDicePerRoll: z.number().int().min(1).max(100),
  customDice: z.array(customDieSchema).max(30, 'Como mucho 30 dados propios'),
});

export const logSchema = z.object({
  usuario: z.uuid({ message: 'Persona no válida' }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Dados de la comunidad: ajustes y registro de tiradas. */
@Controller('dice')
export class DiceController {
  constructor(@Inject(DiceService) private readonly service: DiceService) {}

  @Get()
  async info(@Req() req: AuthRequest) {
    return { dice: await this.service.info(requireViewer(req)) };
  }

  @Put()
  async save(@Req() req: AuthRequest, @Body() body: unknown) {
    return { dice: await this.service.save(requireViewer(req), parse(settingsSchema, body)) };
  }

  @Get('log')
  async log(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuario, limit, offset } = parse(logSchema, query);
    return { rolls: await this.service.log(requireViewer(req), { userId: usuario, limit, offset }) };
  }
}

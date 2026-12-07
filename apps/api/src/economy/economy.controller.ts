import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema } from '../forum/schemas';
import { EconomyService } from './economy.service';

export const points = z.number().int().min(0).max(100_000);

export const settingsSchema = z.object({
  enabled: z.boolean(),
  currency: z.string().trim().min(1, 'Pon un nombre para los puntos').max(30, 'Máximo 30 caracteres'),
  pointsPerTopic: points,
  pointsPerReply: points,
  dailyCap: z.number().int().min(0).max(10_000_000).nullable(),
  minChars: z.number().int().min(0).max(10_000),
  publicInventories: z.boolean(),
  forumRules: z
    .array(z.object({ forumId: idSchema, pointsPerTopic: points.nullable(), pointsPerReply: points.nullable() }))
    .max(200),
  /** Ajustes de la segunda parte: si faltan, se conservan. */
  revokeOnDelete: z.boolean().optional(),
  ranks: z
    .array(
      z.object({
        nombre: z.string().trim().min(1, 'Pon un nombre a cada rango').max(40, 'Máximo 40 caracteres por rango'),
        minimo: z.number().int().min(0).max(1_000_000_000),
      }),
    )
    .max(50, 'Como mucho 50 rangos')
    .optional(),
  rankBasis: z.enum(['ganados', 'saldo', 'mensajes']).optional(),
});

export const rankingQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const pageQuery = z.object({
  usuario: z.uuid({ message: 'Persona no válida' }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const adjustSchema = z.object({
  userId: idSchema,
  amount: z
    .number()
    .int()
    .min(-10_000_000)
    .max(10_000_000)
    .refine((value) => value !== 0, 'La cantidad no puede ser 0'),
  note: z.string().trim().max(300).default(''),
});

export const itemSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(80, 'Máximo 80 caracteres'),
  description: z.string().trim().max(1000, 'Máximo 1000 caracteres').default(''),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === '' || /^https:\/\//.test(value), 'La imagen debe ser un enlace https://')
    .default(''),
  price: z.number().int().min(0).max(100_000_000),
  stock: z.number().int().min(0).max(1_000_000).nullable().default(null),
  perUserLimit: z.number().int().min(1).max(1_000_000).nullable().default(null),
  stackable: z.boolean().default(true),
  forSale: z.boolean().default(true),
  transferable: z.boolean().default(true),
  consumable: z.boolean().default(false),
  position: z.number().int().min(0).max(100_000).default(0),
});

export const buySchema = z.object({ quantity: z.number().int().min(1).max(99).default(1) });
export const transferSchema = z.object({
  itemId: idSchema,
  toUserId: idSchema,
  quantity: z.number().int().min(1).max(1_000_000).default(1),
  note: z.string().trim().max(300).default(''),
});
export const useSchema = z.object({ itemId: idSchema, note: z.string().trim().max(300).default('') });
export const grantSchema = z.object({
  userId: idSchema,
  itemId: idSchema,
  quantity: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0, 'La cantidad no puede ser 0'),
  note: z.string().trim().max(300).default(''),
});

/** Puntos, tienda e inventarios de la comunidad. */
@Controller()
export class EconomyController {
  constructor(@Inject(EconomyService) private readonly service: EconomyService) {}

  @Get('economy')
  async info(@Req() req: AuthRequest) {
    return this.service.info(requireViewer(req));
  }

  @Put('economy/settings')
  async saveSettings(@Req() req: AuthRequest, @Body() body: unknown) {
    return { settings: await this.service.saveSettings(requireViewer(req), parse(settingsSchema, body)) };
  }

  @Get('economy/ledger')
  async ledger(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuario, limit, offset } = parse(pageQuery, query);
    return { entries: await this.service.ledger(requireViewer(req), { userId: usuario, limit, offset }) };
  }

  @Post('economy/adjust')
  async adjust(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.adjust(requireViewer(req), parse(adjustSchema, body));
  }

  /** Clasificación: { ranking: { basis, currency, entries } }. */
  @Get('economy/ranking')
  async ranking(@Req() req: AuthRequest, @Query() query: unknown) {
    return { ranking: await this.service.ranking(requireViewer(req), parse(rankingQuery, query)) };
  }

  @Get('shop/items')
  async items(@Req() req: AuthRequest) {
    return { items: await this.service.items(requireViewer(req)) };
  }

  @Post('shop/items')
  async createItem(@Req() req: AuthRequest, @Body() body: unknown) {
    return { item: await this.service.createItem(requireViewer(req), parse(itemSchema, body)) };
  }

  @Patch('shop/items/:id')
  async updateItem(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return { item: await this.service.updateItem(viewer, parse(idSchema, id), parse(itemSchema, body)) };
  }

  @Delete('shop/items/:id')
  @HttpCode(204)
  async deleteItem(@Req() req: AuthRequest, @Param('id') id: string): Promise<void> {
    await this.service.deleteItem(requireViewer(req), parse(idSchema, id));
  }

  @Post('shop/items/:id/buy')
  @HttpCode(200)
  async buy(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const viewer = requireViewer(req);
    return this.service.buy(viewer, parse(idSchema, id), parse(buySchema, body ?? {}).quantity);
  }

  @Get('inventory/movements')
  async movements(@Req() req: AuthRequest, @Query() query: unknown) {
    const { usuario, limit, offset } = parse(pageQuery, query);
    return { movements: await this.service.movements(requireViewer(req), { userId: usuario, limit, offset }) };
  }

  @Get('inventory/:userId')
  async inventory(@Req() req: AuthRequest, @Param('userId') userId: string) {
    return this.service.inventory(requireViewer(req), parse(idSchema, userId));
  }

  @Post('inventory/transfer')
  @HttpCode(200)
  async transfer(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.transfer(requireViewer(req), parse(transferSchema, body));
  }

  @Post('inventory/use')
  @HttpCode(200)
  async use(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.use(requireViewer(req), parse(useSchema, body));
  }

  @Post('inventory/grant')
  @HttpCode(200)
  async grant(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.grant(requireViewer(req), parse(grantSchema, body));
  }
}

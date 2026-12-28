import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { WHEEL_TIERS } from '@goblins/database';
import { z } from 'zod';
import type { AuthRequest } from '../auth/auth';
import { parse } from '../common/parse';
import { requireViewer } from '../forum/forum.controller';
import { idSchema } from '../forum/schemas';
import { WheelService } from './wheel.service';

export const wheelSchema = z.object({
  enabled: z.boolean(),
  slots: z.array(z.object({ itemId: idSchema, tier: z.enum(WHEEL_TIERS) })).max(60, 'Como mucho 60 casillas'),
});

/** La ruleta del día (los premios son artículos de la tienda). */
@Controller('wheel')
export class WheelController {
  constructor(@Inject(WheelService) private readonly service: WheelService) {}

  @Get()
  async info(@Req() req: AuthRequest) {
    return { wheel: await this.service.info(requireViewer(req)) };
  }

  @Put()
  async save(@Req() req: AuthRequest, @Body() body: unknown) {
    return { wheel: await this.service.save(requireViewer(req), parse(wheelSchema, body)) };
  }

  @Post('spin')
  @HttpCode(200)
  async spin(@Req() req: AuthRequest) {
    return this.service.spin(requireViewer(req));
  }

  @Post('example')
  @HttpCode(200)
  async fillExample(@Req() req: AuthRequest) {
    return { wheel: await this.service.fillExample(requireViewer(req)) };
  }
}

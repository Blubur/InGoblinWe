import { Controller, Get, NotFoundException } from '@nestjs/common';
import * as fs from 'node:fs';
import { SPEC_FILE } from './spec-file';

let cached: unknown;

/**
 * GET /api/v1/openapi.json: la descripción OpenAPI de la API (apps/api/openapi.json, generada con
 * `pnpm --filter @goblins/api openapi`). Pública: solo describe rutas, no da datos. Se puede abrir
 * en cualquier visor de OpenAPI (p. ej. editor.swagger.io).
 */
@Controller('openapi.json')
export class OpenApiController {
  @Get()
  spec() {
    if (cached === undefined) {
      try {
        cached = JSON.parse(fs.readFileSync(SPEC_FILE, 'utf8'));
      } catch {
        throw new NotFoundException('Falta apps/api/openapi.json: genéralo con pnpm --filter @goblins/api openapi');
      }
    }
    return cached;
  }
}

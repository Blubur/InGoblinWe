import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InternalServerErrorException } from '@nestjs/common';
import type { Pool } from '@goblins/database';
import type { TenantRequest } from './tenant';
import { TenantController } from './tenant.controller';

const requestOf = (tenant: TenantRequest['tenant']) => ({ tenant }) as unknown as TenantRequest;

const noBanner = { query: async () => ({ rows: [{ banner_message: '', banner_enabled: false }] }) } as unknown as Pool;
const withBanner = { query: async () => ({ rows: [{ banner_message: 'Mantenimiento el sábado', banner_enabled: true }] }) } as unknown as Pool;

test('tenant: en el panel central responde platform, sin tocar la base de datos', async () => {
  assert.deepEqual(await new TenantController(noBanner).get(requestOf({ kind: 'platform' })), { kind: 'platform' });
});

test('tenant: en una comunidad responde solo nombre e identificador, y el aviso si está encendido', async () => {
  const community = { id: 'id-interno', slug: 'foro', name: 'Mi foro', status: 'active' as const };
  const result = await new TenantController(noBanner).get(requestOf({ kind: 'community', community }));
  assert.deepEqual(result, { kind: 'community', community: { name: 'Mi foro', slug: 'foro' }, banner: null });
  assert.equal(JSON.stringify(result).includes('id-interno'), false);

  const withIt = await new TenantController(withBanner).get(requestOf({ kind: 'community', community }));
  assert.equal(withIt.banner, 'Mantenimiento el sábado');
});

test('tenant: sin contexto resuelto es un error del servidor', async () => {
  await assert.rejects(new TenantController(noBanner).get(requestOf(undefined)), (e) => e instanceof InternalServerErrorException);
});

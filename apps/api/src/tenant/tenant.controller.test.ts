import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InternalServerErrorException } from '@nestjs/common';
import type { TenantRequest } from './tenant';
import { TenantController } from './tenant.controller';

const requestOf = (tenant: TenantRequest['tenant']) => ({ tenant }) as unknown as TenantRequest;

test('tenant: en el panel central responde platform', () => {
  assert.deepEqual(new TenantController().get(requestOf({ kind: 'platform' })), { kind: 'platform' });
});

test('tenant: en una comunidad responde solo nombre e identificador', () => {
  const community = { id: 'id-interno', slug: 'foro', name: 'Mi foro', status: 'active' as const };
  const result = new TenantController().get(requestOf({ kind: 'community', community }));
  assert.deepEqual(result, { kind: 'community', community: { name: 'Mi foro', slug: 'foro' } });
  assert.equal(JSON.stringify(result).includes('id-interno'), false);
});

test('tenant: sin contexto resuelto es un error del servidor', () => {
  assert.throws(() => new TenantController().get(requestOf(undefined)), (e) => e instanceof InternalServerErrorException);
});

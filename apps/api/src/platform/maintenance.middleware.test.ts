import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Response } from 'express';
import type { PlatformMaintenance } from '@goblins/database';
import { createMaintenanceMiddleware, DEFAULT_MAINTENANCE_MESSAGE, type MaintenanceRequest } from './maintenance.middleware';

const community = { kind: 'community' as const, community: { id: 'c1', slug: 'foro', name: 'Foro', status: 'active' as const } };

function setup(setting: PlatformMaintenance, owners: string[] = []) {
  let clock = 0;
  const calls = { load: 0, isOwner: 0 };
  const state = { setting };
  const middleware = createMaintenanceMiddleware({
    load: async () => {
      calls.load++;
      return state.setting;
    },
    isOwner: async (userId) => {
      calls.isOwner++;
      return owners.includes(userId);
    },
    ttlMs: 1000,
    now: () => clock,
  });
  async function run(options: { tenant?: MaintenanceRequest['tenant']; path?: string; userId?: string } = {}) {
    const req = {
      tenant: 'tenant' in options ? options.tenant : community,
      path: options.path ?? '/api/v1/forums',
      ...(options.userId ? { auth: { userId: options.userId } } : {}),
    } as unknown as MaintenanceRequest;
    const out: { status?: number; body?: unknown; nextCalled: boolean; nextError?: unknown } = { nextCalled: false };
    const res = {
      status(code: number) {
        out.status = code;
        return this;
      },
      json(body: unknown) {
        out.body = body;
        return this;
      },
    } as unknown as Response;
    const next: NextFunction = (error?: unknown) => {
      out.nextCalled = true;
      out.nextError = error;
    };
    await middleware(req, res, next);
    return { req, out };
  }
  return { run, calls, state, tick: (ms: number) => (clock += ms) };
}

test('mantenimiento apagado: todo pasa y no se pregunta quién es', async () => {
  const { run, calls } = setup({ enabled: false, message: '' });
  const { req, out } = await run({ userId: 'u1' });
  assert.equal(out.nextCalled, true);
  assert.equal(req.maintenance, undefined);
  assert.equal(calls.isOwner, 0);
});

test('mantenimiento activo: las peticiones a una comunidad responden 503 con el mensaje', async () => {
  const { run } = setup({ enabled: true, message: '  Volvemos a las 20:00  ' });
  const { out } = await run({ userId: 'u1' });
  assert.equal(out.nextCalled, false);
  assert.equal(out.status, 503);
  assert.deepEqual(out.body, { statusCode: 503, message: 'Volvemos a las 20:00', maintenance: true });
  // Sin sesión, igual; y sin mensaje se usa el de por defecto.
  const empty = setup({ enabled: true, message: '   ' });
  const anonymous = await empty.run();
  assert.equal(anonymous.out.status, 503);
  assert.deepEqual(anonymous.out.body, { statusCode: 503, message: DEFAULT_MAINTENANCE_MESSAGE, maintenance: true });
});

test('mantenimiento activo: /tenant, entrar, salir, ver la sesión y recuperar la contraseña siguen abiertos; registrarse no', async () => {
  const { run } = setup({ enabled: true, message: 'Mantenimiento' });
  const open = ['/api/v1/tenant', '/api/v1/auth/login', '/api/v1/auth/logout', '/api/v1/auth/me', '/api/v1/auth/forgot-password', '/api/v1/auth/reset-password'];
  for (const path of open) {
    const { req, out } = await run({ path });
    assert.equal(out.nextCalled, true, path);
    assert.deepEqual(req.maintenance, { message: 'Mantenimiento', bypass: false }, path);
  }
  assert.equal((await run({ path: '/api/v1/auth/register' })).out.status, 503);
  assert.equal((await run({ path: '/api/v1/tenant/otra-cosa' })).out.status, 503);
});

test('mantenimiento activo: las cuentas propietarias pasan y se les avisa', async () => {
  const { run } = setup({ enabled: true, message: 'Mantenimiento' }, ['owner-1']);
  const { req, out } = await run({ userId: 'owner-1' });
  assert.equal(out.nextCalled, true);
  assert.deepEqual(req.maintenance, { message: 'Mantenimiento', bypass: true });
  assert.equal((await run({ userId: 'otra' })).out.status, 503);
});

test('mantenimiento: el panel central no se ve afectado y ni siquiera lee el ajuste', async () => {
  const { run, calls } = setup({ enabled: true, message: 'Mantenimiento' });
  const { out } = await run({ tenant: { kind: 'platform' }, userId: 'u1' });
  assert.equal(out.nextCalled, true);
  assert.equal(calls.load, 0);
});

test('mantenimiento: el ajuste se recuerda unos segundos y luego se vuelve a leer', async () => {
  const { run, calls, state, tick } = setup({ enabled: false, message: '' });
  await run();
  await run();
  assert.equal(calls.load, 1);
  state.setting = { enabled: true, message: 'Ya' };
  assert.equal((await run()).out.nextCalled, true, 'dentro del margen, sigue el valor recordado');
  tick(1000);
  assert.equal((await run()).out.status, 503);
  assert.equal(calls.load, 2);
});

test('mantenimiento: si falla la lectura, el error pasa al manejador de errores', async () => {
  const middleware = createMaintenanceMiddleware({
    load: async () => {
      throw new Error('sin base de datos');
    },
    isOwner: async () => false,
  });
  let received: unknown;
  await middleware({ tenant: community, path: '/api/v1/forums' } as unknown as MaintenanceRequest, {} as Response, (error?: unknown) => {
    received = error;
  });
  assert.ok(received instanceof Error);
});

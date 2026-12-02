import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { createTempDatabase, type Pool, type TempDatabase } from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import type { Tenant } from '../tenant/tenant';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { setUserStatusSchema, updateUserSchema } from './schemas';

loadRootEnv();

// ---------- Esquema ----------

test('esquema: canCreateCommunities es obligatorio y booleano', () => {
  assert.equal(updateUserSchema.safeParse({ canCreateCommunities: true }).success, true);
  assert.equal(updateUserSchema.safeParse({ canCreateCommunities: false }).success, true);
  for (const bad of [{}, { canCreateCommunities: 'true' }, { canCreateCommunities: 1 }, { canCreateCommunities: null }]) {
    assert.equal(updateUserSchema.safeParse(bad).success, false);
  }
});

test('esquema: status es "active" o "disabled"', () => {
  assert.equal(setUserStatusSchema.safeParse({ status: 'active' }).success, true);
  assert.equal(setUserStatusSchema.safeParse({ status: 'disabled' }).success, true);
  assert.equal(setUserStatusSchema.safeParse({ status: 'owner' }).success, false);
  assert.equal(setUserStatusSchema.safeParse({}).success, false);
});

// ---------- Controlador (con servicio simulado) ----------

const calls: { method: string; args: unknown[] }[] = [];
const fakeService = {
  listUsers: async () => {
    calls.push({ method: 'listUsers', args: [] });
    return [];
  },
  setCanCreateCommunities: async (...args: unknown[]) => {
    calls.push({ method: 'setCanCreateCommunities', args });
    return { id: args[0] };
  },
  setStatus: async (...args: unknown[]) => {
    calls.push({ method: 'setStatus', args });
    return { id: args[0] };
  },
  stats: async () => {
    calls.push({ method: 'stats', args: [] });
    return { communitiesTotal: 0 };
  },
  auditLog: async (...args: unknown[]) => {
    calls.push({ method: 'auditLog', args });
    return [];
  },
} as unknown as PlatformService;

const ownerAuth: AuthContext = { userId: 'u1', email: 'dueno@example.com', displayName: 'Dueño', avatarUrl: '', role: 'owner', canCreateCommunities: true, csrfToken: 'x' };
const userAuth: AuthContext = { ...ownerAuth, userId: 'u2', role: 'user', canCreateCommunities: true };
const platform: Tenant = { kind: 'platform' };
const inCommunity: Tenant = { kind: 'community', community: { id: 'c1', slug: 'foro', name: 'Foro', status: 'active' } };
const requestOf = (tenant: Tenant | undefined, auth?: AuthContext) => ({ tenant, auth }) as unknown as AuthRequest;
const USER_ID = '3f8f2f0e-6f43-4b7e-8d3a-0a5c9a1b2c3d';

test('controlador: sin sesión 401; cuenta normal, miembro o desde una comunidad, 403; el servicio no se toca', async () => {
  calls.length = 0;
  const controller = new PlatformController(fakeService);
  const body = { canCreateCommunities: true };
  await assert.rejects(controller.list(requestOf(platform)), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.update(requestOf(platform), USER_ID, body), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.setStatus(requestOf(platform), USER_ID, { status: 'disabled' }), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.stats(requestOf(platform)), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.auditLog(requestOf(platform), {}), (e) => e instanceof UnauthorizedException);
  for (const auth of [userAuth, { ...userAuth, role: 'admin' as const }, { ...userAuth, role: 'member' as const }]) {
    await assert.rejects(controller.list(requestOf(platform, auth)), (e) => e instanceof ForbiddenException);
    await assert.rejects(controller.update(requestOf(platform, auth), USER_ID, body), (e) => e instanceof ForbiddenException);
  }
  // Ni siendo propietario desde el host de una comunidad.
  await assert.rejects(controller.list(requestOf(inCommunity, ownerAuth)), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.update(requestOf(inCommunity, ownerAuth), USER_ID, body), (e) => e instanceof ForbiddenException);
  assert.equal(calls.length, 0);
});

test('controlador: el propietario lista y cambia el interruptor; datos inválidos dan 400', async () => {
  calls.length = 0;
  const controller = new PlatformController(fakeService);
  const req = requestOf(platform, ownerAuth);
  assert.deepEqual(await controller.list(req), { users: [] });
  await controller.update(req, USER_ID, { canCreateCommunities: false });
  assert.deepEqual(calls[1], { method: 'setCanCreateCommunities', args: [USER_ID, false, ownerAuth.userId] });
  await assert.rejects(controller.update(req, 'no-es-uuid', { canCreateCommunities: true }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.update(req, USER_ID, { canCreateCommunities: 'si' }), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 2);
});

test('controlador: el propietario suspende y reactiva una cuenta; status inválido da 400', async () => {
  calls.length = 0;
  const controller = new PlatformController(fakeService);
  const req = requestOf(platform, ownerAuth);
  await controller.setStatus(req, USER_ID, { status: 'disabled' });
  assert.deepEqual(calls[0], { method: 'setStatus', args: [USER_ID, 'disabled', ownerAuth.userId] });
  await assert.rejects(controller.setStatus(req, USER_ID, { status: 'suspendido' }), (e) => e instanceof BadRequestException);
});

test('controlador: estadísticas y registro, con la paginación de before', async () => {
  calls.length = 0;
  const controller = new PlatformController(fakeService);
  const req = requestOf(platform, ownerAuth);
  assert.deepEqual(await controller.stats(req), { communitiesTotal: 0 });
  await controller.auditLog(req, {});
  assert.deepEqual(calls[1], { method: 'auditLog', args: [{ before: undefined }] });
  const before = '2026-12-01T00:00:00Z';
  await controller.auditLog(req, { before });
  assert.deepEqual(calls[2], { method: 'auditLog', args: [{ before }] });
});

// ---------- Servicio contra PostgreSQL real ----------

let temp: TempDatabase | undefined;
let skipReason: string | undefined;
let pool: Pool;
let service: PlatformService;
let actorId: string;

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) {
    skipReason = created.skipReason;
    return;
  }
  temp = created.db;
  pool = temp.pool;
  service = new PlatformService(pool);
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash, is_platform_owner) VALUES ('dueno-real@example.com', 'Dueño', 'x', true) RETURNING id`,
  );
  actorId = r.rows[0].id;
});

after(async () => {
  await temp?.drop();
});

function skipIfNoDb(t: TestContext): boolean {
  if (!skipReason) return false;
  t.skip(skipReason);
  return true;
}

test('servicio: activa y retira el permiso, deja constancia, y devuelve la cuenta sin el hash', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('amigo-permiso@example.com', 'Amigo', 'x') RETURNING id`,
  );
  const id = r.rows[0].id as string;
  const on = await service.setCanCreateCommunities(id, true, actorId);
  assert.equal(on.canCreateCommunities, true);
  assert.equal(on.email, 'amigo-permiso@example.com');
  assert.ok(!('passwordHash' in on));
  assert.equal((await service.setCanCreateCommunities(id, false, actorId)).canCreateCommunities, false);
  assert.ok((await service.listUsers()).some((u) => u.id === id));
  const entries = await service.auditLog();
  assert.ok(entries.some((e) => e.action === 'account.can_create_communities' && e.targetId === id && e.detail.canCreateCommunities === false));
});

test('servicio: una cuenta inexistente da 404', async (t) => {
  if (skipIfNoDb(t)) return;
  await assert.rejects(
    service.setCanCreateCommunities('00000000-0000-0000-0000-000000000000', true, actorId),
    (e) => e instanceof NotFoundException,
  );
});

test('servicio: suspende y reactiva una cuenta; no la propia, y nunca la del propietario', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('suspendible@example.com', 'S', 'x') RETURNING id`,
  );
  const id = r.rows[0].id as string;
  assert.equal((await service.setStatus(id, 'disabled', actorId)).status, 'disabled');
  assert.equal((await service.setStatus(id, 'active', actorId)).status, 'active');
  await assert.rejects(service.setStatus(actorId, 'disabled', actorId), (e) => e instanceof BadRequestException);
  await assert.rejects(service.setStatus(actorId, 'disabled', 'otro-id'), (e) => e instanceof NotFoundException);
  const entries = await service.auditLog();
  assert.ok(entries.some((e) => e.action === 'account.status' && e.targetId === id && e.detail.status === 'active'));
});

test('servicio: estadísticas de la plataforma', async (t) => {
  if (skipIfNoDb(t)) return;
  const stats = await service.stats();
  assert.ok(stats.accountsTotal >= 1);
  assert.equal(typeof stats.communitiesTotal, 'number');
  assert.equal(typeof stats.topicsTotal, 'number');
});

test('servicio: el registro pagina con before, lo más reciente primero', async (t) => {
  if (skipIfNoDb(t)) return;
  const page = await service.auditLog({ limit: 2 });
  assert.ok(page.length <= 50);
  if (page.length >= 2) {
    assert.ok(new Date(page[0]!.createdAt).getTime() >= new Date(page[1]!.createdAt).getTime());
    const older = await service.auditLog({ before: page[0]!.createdAt });
    assert.ok(older.every((e) => new Date(e.createdAt).getTime() < new Date(page[0]!.createdAt).getTime()));
  }
});

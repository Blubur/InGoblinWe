import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { createTempDatabase, enableTwoFactor, recordLoginFailure, startTwoFactorSetup, type Pool, type TempDatabase } from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import type { Tenant } from '../tenant/tenant';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { addBlockSchema, loginFailuresQuery, setUserStatusSchema, updateUserSchema } from './schemas';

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

test('servicio: ficha de cuenta con sus comunidades', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('con-ficha@example.com', 'Ficha', 'x') RETURNING id`,
  );
  const id = r.rows[0].id as string;
  const detail = await service.accountDetail(id);
  assert.equal(detail.user.id, id);
  assert.deepEqual(detail.memberships, []);
  await assert.rejects(service.accountDetail('00000000-0000-0000-0000-000000000000'), (e) => e instanceof NotFoundException);
});

test('servicio: nombra propietaria, deja constancia, y no admite deshacerlo desde aquí', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('futura-dueña@example.com', 'Futura', 'x') RETURNING id`,
  );
  const id = r.rows[0].id as string;
  const promoted = await service.promoteToOwner(id, actorId);
  assert.equal(promoted.isPlatformOwner, true);
  const entries = await service.auditLog();
  assert.ok(entries.some((e) => e.action === 'account.promote_owner' && e.targetId === id));
  await assert.rejects(
    service.promoteToOwner('00000000-0000-0000-0000-000000000000', actorId),
    (e) => e instanceof NotFoundException,
  );
});

test('servicio: crecimiento semanal y comunidades más activas no fallan sin datos', async (t) => {
  if (skipIfNoDb(t)) return;
  const growth = await service.growth(4);
  assert.equal(growth.length, 4);
  assert.ok(growth.every((w) => typeof w.accounts === 'number' && typeof w.communities === 'number'));
  const active = await service.activeCommunities({ days: 7, limit: 5 });
  assert.ok(Array.isArray(active));
});

test('servicio: el aviso global se guarda y se recupera', async (t) => {
  if (skipIfNoDb(t)) return;
  const saved = await service.setBanner({ message: 'Mantenimiento esta noche', enabled: true }, actorId);
  assert.deepEqual(saved, { message: 'Mantenimiento esta noche', enabled: true });
  assert.deepEqual(await service.banner(), { message: 'Mantenimiento esta noche', enabled: true });
  const entries = await service.auditLog();
  assert.ok(entries.some((e) => e.action === 'platform.banner' && e.detail.enabled === true));
  await service.setBanner({ message: '', enabled: false }, actorId);
});

test('controlador: el modo mantenimiento solo lo ve y lo cambia el propietario, y el cuerpo se valida', async () => {
  const recorded: { method: string; args: unknown[] }[] = [];
  const service = {
    maintenance: async () => {
      recorded.push({ method: 'maintenance', args: [] });
      return { message: '', enabled: false };
    },
    setMaintenance: async (...args: unknown[]) => {
      recorded.push({ method: 'setMaintenance', args });
      return args[0];
    },
  } as unknown as PlatformService;
  const controller = new PlatformController(service);
  const body = { message: '  Volvemos pronto ', enabled: true };
  await assert.rejects(controller.getMaintenance(requestOf(platform)), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.setMaintenance(requestOf(platform, userAuth), body), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.setMaintenance(requestOf(inCommunity, ownerAuth), body), (e) => e instanceof ForbiddenException);
  assert.equal(recorded.length, 0);

  const owner = requestOf(platform, ownerAuth);
  assert.deepEqual(await controller.getMaintenance(owner), { message: '', enabled: false });
  await controller.setMaintenance(owner, body);
  assert.deepEqual(recorded[1], { method: 'setMaintenance', args: [{ message: 'Volvemos pronto', enabled: true }, 'u1'] });
  await assert.rejects(controller.setMaintenance(owner, { message: 'x', enabled: 'si' }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.setMaintenance(owner, { message: 'x'.repeat(501), enabled: true }), (e) => e instanceof BadRequestException);
});

test('controlador: enviar el enlace de restablecimiento es solo del propietario; el id y el cuerpo se validan', async () => {
  const recorded: { method: string; args: unknown[] }[] = [];
  const service = {
    sendPasswordReset: async (...args: unknown[]) => {
      recorded.push({ method: 'sendPasswordReset', args });
      return { status: 'sent', sessionsClosed: 0 };
    },
  } as unknown as PlatformService;
  const controller = new PlatformController(service);
  await assert.rejects(controller.sendPasswordReset(requestOf(platform), USER_ID, { closeSessions: true }), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.sendPasswordReset(requestOf(platform, userAuth), USER_ID, { closeSessions: true }), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.sendPasswordReset(requestOf(inCommunity, ownerAuth), USER_ID, { closeSessions: true }), (e) => e instanceof ForbiddenException);
  assert.equal(recorded.length, 0);
  const req = { tenant: platform, auth: ownerAuth, headers: { host: 'panel.test' } } as unknown as AuthRequest;
  assert.deepEqual(await controller.sendPasswordReset(req, USER_ID, { closeSessions: true }), { status: 'sent', sessionsClosed: 0 });
  assert.deepEqual(recorded[0]!.args, [USER_ID, { closeSessions: true, host: 'panel.test' }, 'u1']);
  await assert.rejects(controller.sendPasswordReset(req, 'no-es-uuid', { closeSessions: true }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.sendPasswordReset(req, USER_ID, { closeSessions: 'si' }), (e) => e instanceof BadRequestException);
});

test('servicio: enviar el enlace de restablecimiento cierra las sesiones si se pide y queda en el registro', async (t) => {
  if (skipIfNoDb(t)) return;
  const sentTo: string[] = [];
  let answer: 'sent' | 'unavailable' | 'not_found' = 'sent';
  const withResets = new PlatformService(pool, {
    sendPasswordResetFor: async (userId) => {
      sentTo.push(userId);
      return answer;
    },
  });
  const r = await pool.query(`INSERT INTO users (email, display_name, password_hash) VALUES ('olvidadiza@example.com', 'Olvidadiza', 'x') RETURNING id`);
  const id = r.rows[0].id as string;
  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, community_id, expires_at) VALUES ('ses-a', $1, NULL, now() + interval '1 day'), ('ses-b', $1, NULL, now() + interval '1 day')`,
    [id],
  );

  assert.deepEqual(await withResets.sendPasswordReset(id, { closeSessions: false, host: 'panel.test' }, actorId), { status: 'sent', sessionsClosed: 0 });
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [id])).rows[0].n, 2);
  assert.deepEqual(await withResets.sendPasswordReset(id, { closeSessions: true, host: 'panel.test' }, actorId), { status: 'sent', sessionsClosed: 2 });
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id = $1`, [id])).rows[0].n, 0);
  assert.deepEqual(sentTo, [id, id]);
  const entries = await withResets.auditLog();
  assert.ok(entries.some((e) => e.action === 'account.password_reset' && e.targetId === id && e.detail.sessionsClosed === 2));

  // Sin correo configurado: error claro y no se cierra nada.
  answer = 'unavailable';
  await assert.rejects(withResets.sendPasswordReset(id, { closeSessions: true, host: 'panel.test' }, actorId), (e) => e instanceof BadRequestException);
  // Cuenta suspendida o inexistente.
  answer = 'sent';
  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [id]);
  await assert.rejects(withResets.sendPasswordReset(id, { closeSessions: false, host: 'panel.test' }, actorId), (e) => e instanceof BadRequestException);
  await assert.rejects(
    withResets.sendPasswordReset('00000000-0000-0000-0000-000000000000', { closeSessions: false, host: 'panel.test' }, actorId),
    (e) => e instanceof NotFoundException,
  );
  // Sin el emisor de enlaces (como en el resto de estas pruebas), no se puede.
  await assert.rejects(service.sendPasswordReset(id, { closeSessions: false, host: 'panel.test' }, actorId), (e) => e instanceof BadRequestException);
});

test('servicio: quitar la verificación en dos pasos de otra cuenta (no la propia), con registro', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(`INSERT INTO users (email, display_name, password_hash) VALUES ('sin-movil@example.com', 'Sin móvil', 'x') RETURNING id`);
  const id = r.rows[0].id as string;
  assert.equal((await service.accountDetail(id)).twoFactorEnabled, false);
  await assert.rejects(service.resetTwoFactor(id, actorId), (e) => e instanceof BadRequestException, 'sin activar no hay nada que quitar');
  await startTwoFactorSetup(pool, id, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  await enableTwoFactor(pool, id, { step: 1, recoveryCodeHashes: ['h'] });
  assert.equal((await service.accountDetail(id)).twoFactorEnabled, true);
  await assert.rejects(service.resetTwoFactor(actorId, actorId), (e) => e instanceof BadRequestException, 'la propia, desde Mi cuenta');
  await service.resetTwoFactor(id, actorId);
  assert.equal((await service.accountDetail(id)).twoFactorEnabled, false);
  assert.ok((await service.auditLog()).some((e) => e.action === 'account.two_factor_reset' && e.targetId === id));
});

test('controlador: quitar la verificación en dos pasos es solo del propietario', async () => {
  const recorded: unknown[][] = [];
  const controller = new PlatformController({ resetTwoFactor: async (...args: unknown[]) => void recorded.push(args) } as unknown as PlatformService);
  await assert.rejects(controller.resetTwoFactor(requestOf(platform), USER_ID), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.resetTwoFactor(requestOf(platform, userAuth), USER_ID), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.resetTwoFactor(requestOf(inCommunity, ownerAuth), USER_ID), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.resetTwoFactor(requestOf(platform, ownerAuth), 'no-es-uuid'), (e) => e instanceof BadRequestException);
  assert.equal(recorded.length, 0);
  await controller.resetTwoFactor(requestOf(platform, ownerAuth), USER_ID);
  assert.deepEqual(recorded, [[USER_ID, 'u1']]);
});

test('servicio: el modo mantenimiento se guarda, se recupera y queda en el registro', async (t) => {
  if (skipIfNoDb(t)) return;
  assert.deepEqual(await service.maintenance(), { message: '', enabled: false });
  const saved = await service.setMaintenance({ message: 'Volvemos a las 20:00', enabled: true }, actorId);
  assert.deepEqual(saved, { message: 'Volvemos a las 20:00', enabled: true });
  assert.deepEqual(await service.maintenance(), { message: 'Volvemos a las 20:00', enabled: true });
  const entries = await service.auditLog();
  assert.ok(entries.some((e) => e.action === 'platform.maintenance' && e.detail.enabled === true));
  await service.setMaintenance({ message: '', enabled: false }, actorId);
  assert.deepEqual(await service.maintenance(), { message: '', enabled: false });
});

// ---------- Lista negra, intentos fallidos y cambio de correo ----------

test('esquemas: lista negra e intentos fallidos', () => {
  assert.deepEqual(addBlockSchema.parse({ kind: 'ip', value: ' 1.2.3.4 ' }), { kind: 'ip', value: '1.2.3.4', reason: '', expiresInDays: null });
  assert.equal(addBlockSchema.safeParse({ kind: 'dominio', value: 'x' }).success, false);
  assert.equal(addBlockSchema.safeParse({ kind: 'ip', value: '' }).success, false);
  assert.equal(addBlockSchema.safeParse({ kind: 'ip', value: '1.2.3.4', expiresInDays: 0 }).success, false);
  assert.equal(addBlockSchema.safeParse({ kind: 'ip', value: '1.2.3.4', expiresInDays: 1.5 }).success, false);
  assert.equal(addBlockSchema.safeParse({ kind: 'ip', value: '1.2.3.4', reason: 'x'.repeat(301) }).success, false);
  assert.equal(loginFailuresQuery.parse({}).hours, 24);
  assert.equal(loginFailuresQuery.parse({ hours: '168' }).hours, 168);
  assert.equal(loginFailuresQuery.safeParse({ hours: '0' }).success, false);
  assert.equal(loginFailuresQuery.safeParse({ hours: '9999' }).success, false);
});

test('controlador: lista negra, intentos fallidos y cambio de correo son solo del propietario; se valida todo', async () => {
  const recorded: { method: string; args: unknown[] }[] = [];
  const record = (method: string, answer: unknown) => async (...args: unknown[]) => (recorded.push({ method, args }), answer);
  const controller = new PlatformController({
    listBlocks: record('listBlocks', []),
    addBlock: record('addBlock', { id: 'b1' }),
    removeBlock: record('removeBlock', undefined),
    loginFailures: record('loginFailures', { total: 0 }),
    changeEmail: record('changeEmail', { user: { id: USER_ID }, noticeSent: false }),
  } as unknown as PlatformService);
  const calls: [string, (req: AuthRequest) => Promise<unknown>][] = [
    ['blocklist', (r) => controller.blocklist(r)],
    ['addBlock', (r) => controller.addBlock(r, { kind: 'ip', value: '1.2.3.4' })],
    ['removeBlock', (r) => controller.removeBlock(r, USER_ID)],
    ['loginFailures', (r) => controller.loginFailures(r, {})],
    ['changeEmail', (r) => controller.changeEmail(r, USER_ID, { email: 'nuevo@example.com' })],
  ];
  for (const [, call] of calls) {
    await assert.rejects(call(requestOf(platform)), (e) => e instanceof UnauthorizedException);
    await assert.rejects(call(requestOf(platform, userAuth)), (e) => e instanceof ForbiddenException);
    await assert.rejects(call(requestOf(inCommunity, ownerAuth)), (e) => e instanceof ForbiddenException);
  }
  assert.equal(recorded.length, 0);
  const owner = requestOf(platform, ownerAuth);
  for (const [, call] of calls) await call(owner);
  assert.deepEqual(
    recorded.map((r) => [r.method, r.args]),
    [
      ['listBlocks', []],
      ['addBlock', [{ kind: 'ip', value: '1.2.3.4', reason: '', expiresInDays: null }, 'u1', 'desconocida']],
      ['removeBlock', [USER_ID, 'u1']],
      ['loginFailures', [24]],
      ['changeEmail', [USER_ID, 'nuevo@example.com', 'u1']],
    ],
  );
  await assert.rejects(controller.removeBlock(owner, 'no-es-uuid'), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.changeEmail(owner, USER_ID, { email: 'no-es-correo' }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.changeEmail(owner, 'no-es-uuid', { email: 'a@b.com' }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.addBlock(owner, { kind: 'ip' }), (e) => e instanceof BadRequestException);
  // La IP de quien pide va al servicio (la de la conexión, sin el secreto del proxy).
  recorded.length = 0;
  const withSocket = { tenant: platform, auth: ownerAuth, headers: { 'x-goblins-client-ip': '6.6.6.6' }, socket: { remoteAddress: '192.0.2.4' } } as unknown as AuthRequest;
  await controller.addBlock(withSocket, { kind: 'ip', value: '1.2.3.4' });
  assert.equal(recorded[0]!.args[2], '192.0.2.4');
});

test('servicio: añade, renueva y quita entradas de la lista negra, con registro y avisando a la caché', async (t) => {
  if (skipIfNoDb(t)) return;
  let invalidations = 0;
  const withCache = new PlatformService(pool, undefined, { invalidate: () => void invalidations++ });
  await assert.rejects(withCache.addBlock({ kind: 'ip', value: '1.2.3.4/4', reason: '', expiresInDays: null }, actorId), (e) => e instanceof BadRequestException);
  await assert.rejects(withCache.addBlock({ kind: 'email', value: 'no vale', reason: '', expiresInDays: null }, actorId), (e) => e instanceof BadRequestException);
  // No deja bloquear la IP (o un rango con la IP) desde la que se hace la petición.
  await assert.rejects(withCache.addBlock({ kind: 'ip', value: '198.51.100.0/24', reason: '', expiresInDays: null }, actorId, '::ffff:198.51.100.20'), (e) => e instanceof BadRequestException);
  await assert.rejects(withCache.addBlock({ kind: 'ip', value: '198.51.100.20', reason: '', expiresInDays: null }, actorId, '198.51.100.20'), (e) => e instanceof BadRequestException);
  assert.equal(invalidations, 0);

  const ip = await withCache.addBlock({ kind: 'ip', value: '192.0.2.77/24', reason: 'bots', expiresInDays: 7 }, actorId);
  assert.equal(ip.value, '192.0.2.0/24');
  assert.equal(ip.reason, 'bots');
  assert.equal(ip.createdByEmail, 'dueno-real@example.com');
  assert.ok(ip.expiresAt && new Date(ip.expiresAt).getTime() > Date.now() + 6 * 86_400_000);
  // La misma otra vez: se renueva (sin caducidad ahora), no se duplica.
  const again = await withCache.addBlock({ kind: 'ip', value: '192.0.2.0/24', reason: 'bots otra vez', expiresInDays: null }, actorId);
  assert.equal(again.id, ip.id);
  assert.equal(again.expiresAt, null);
  const domain = await withCache.addBlock({ kind: 'email', value: 'Correo-Basura.test', reason: '', expiresInDays: null }, actorId);
  assert.equal(domain.value, '@correo-basura.test');
  assert.deepEqual((await withCache.listBlocks()).map((b) => b.value).sort(), ['192.0.2.0/24', '@correo-basura.test']);
  assert.equal(invalidations, 3);

  await withCache.removeBlock(ip.id, actorId);
  await assert.rejects(withCache.removeBlock(ip.id, actorId), (e) => e instanceof NotFoundException);
  assert.equal(invalidations, 4);
  assert.deepEqual((await withCache.listBlocks()).map((b) => b.value), ['@correo-basura.test']);
  const log = await withCache.auditLog();
  assert.ok(log.some((e) => e.action === 'platform.block_add' && e.detail.value === '@correo-basura.test'));
  assert.ok(log.some((e) => e.action === 'platform.block_remove' && e.targetId === ip.id && e.detail.value === '192.0.2.0/24'));
  await withCache.removeBlock(domain.id, actorId);
});

test('servicio: resumen de intentos fallidos por IP y por correo', async (t) => {
  if (skipIfNoDb(t)) return;
  const r = await pool.query(`INSERT INTO users (email, display_name, password_hash) VALUES ('atacada@example.com', 'Atacada', 'x') RETURNING id`);
  const id = r.rows[0].id as string;
  for (const ip of ['192.0.2.1', '192.0.2.1', '192.0.2.1', '192.0.2.2']) {
    await recordLoginFailure(pool, { userId: id, email: 'atacada@example.com', ip, communityId: null, reason: 'password' });
  }
  await recordLoginFailure(pool, { userId: null, email: 'nadie@example.com', ip: '192.0.2.1', communityId: null, reason: 'unknown' });
  // Uno antiguo, fuera de la ventana.
  await pool.query(`INSERT INTO login_failures (email, ip, reason, created_at) VALUES ('viejo@example.com', '192.0.2.9', 'unknown', now() - interval '3 days')`);

  const summary = await service.loginFailures(24);
  assert.equal(summary.hours, 24);
  assert.equal(summary.total, 5);
  assert.deepEqual(summary.byIp.map((b) => [b.ip, b.attempts, b.emails]), [['192.0.2.1', 4, 2], ['192.0.2.2', 1, 1]]);
  assert.deepEqual(summary.byEmail.map((b) => [b.email, b.userId, b.attempts, b.ips]), [['atacada@example.com', id, 4, 2], ['nadie@example.com', null, 1, 1]]);
  assert.equal(summary.recent.length, 5);
  assert.equal(summary.recent[0]!.email, 'nadie@example.com');
  assert.equal(summary.recent[0]!.communitySlug, null);
  assert.equal((await service.loginFailures(24 * 7)).total, 6);
});

test('servicio: cambiar el correo de otra cuenta, con aviso a la dirección antigua y registro', async (t) => {
  if (skipIfNoDb(t)) return;
  const notices: unknown[] = [];
  const withMail = new PlatformService(pool, {
    sendPasswordResetFor: async () => 'sent',
    sendEmailChangedNotice: async (input) => (notices.push(input), true),
  });
  const r = await pool.query(
    `INSERT INTO users (email, display_name, password_hash, email_verified_at) VALUES ('vieja@example.com', 'Mudanza', 'x', now()) RETURNING id`,
  );
  const id = r.rows[0].id as string;
  await pool.query(`INSERT INTO users (email, display_name, password_hash) VALUES ('ocupada@example.com', 'Otra', 'x')`);

  await assert.rejects(withMail.changeEmail(actorId, 'yo@example.com', actorId), (e) => e instanceof BadRequestException);
  await assert.rejects(withMail.changeEmail(id, 'vieja@example.com', actorId), (e) => e instanceof BadRequestException);
  await assert.rejects(withMail.changeEmail(id, 'ocupada@example.com', actorId), (e) => e instanceof ConflictException);
  await assert.rejects(withMail.changeEmail('00000000-0000-0000-0000-000000000000', 'x@example.com', actorId), (e) => e instanceof NotFoundException);
  assert.equal(notices.length, 0);

  const result = await withMail.changeEmail(id, 'nueva@example.com', actorId);
  assert.equal(result.user.email, 'nueva@example.com');
  assert.equal(result.noticeSent, true);
  assert.deepEqual(notices, [{ oldEmail: 'vieja@example.com', displayName: 'Mudanza', newEmail: 'nueva@example.com' }]);
  const verified = await pool.query(`SELECT email_verified_at FROM users WHERE id = $1`, [id]);
  assert.equal(verified.rows[0].email_verified_at, null, 'el correo nuevo queda sin confirmar');
  assert.ok((await withMail.auditLog()).some((e) => e.action === 'account.email' && e.targetId === id && e.detail.from === 'vieja@example.com' && e.detail.to === 'nueva@example.com'));

  // Sin correo configurado se cambia igual, pero no sale el aviso.
  assert.equal((await service.changeEmail(id, 'otra-mas@example.com', actorId)).noticeSent, false);
});

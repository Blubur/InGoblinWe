import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { loadRootEnv, type AppConfig } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, type TempDatabase } from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import { AuthService } from '../auth/auth.service';
import { PasswordHasher } from '../auth/password';
import { totpCode, totpStep } from '../auth/totp';
import { AccessController } from '../forum/access.controller';
import { AccessService } from '../forum/access.service';
import { ForumController } from '../forum/forum.controller';
import { ForumService } from '../forum/forum.service';
import type { Tenant } from '../tenant/tenant';
import { AccountController, DirectoryController, UsersController } from './account.controller';
import { AccountService } from './account.service';
import { changeEmailSchema, changePasswordSchema, directorySchema, updateProfileSchema } from './schemas';

loadRootEnv();

const CONFIG = { NODE_ENV: 'test' } as AppConfig;
const COOKIE = 'goblins_session';

// ---------- Esquemas ----------

test('esquema de perfil: recorta, admite vaciar y pide al menos un campo', () => {
  assert.deepEqual(updateProfileSchema.parse({ bio: '  Hola  ' }), { bio: 'Hola' });
  assert.deepEqual(updateProfileSchema.parse({ signature: '   ' }), { signature: '' });
  assert.equal(updateProfileSchema.safeParse({}).success, false);
  assert.equal(updateProfileSchema.safeParse({ displayName: '   ' }).success, false);
  assert.equal(updateProfileSchema.safeParse({ displayName: 'x'.repeat(65) }).success, false);
  assert.equal(updateProfileSchema.safeParse({ bio: 'x'.repeat(1001) }).success, false);
  assert.equal(updateProfileSchema.safeParse({ signature: 'x'.repeat(301) }).success, false);
  assert.equal(updateProfileSchema.safeParse({ bio: 'x'.repeat(1000), signature: 'y'.repeat(300) }).success, true);
});

test('esquema de perfil: el avatar es un enlace https o vacío', () => {
  const url = 'https://i.imgur.com/abc123.png';
  assert.deepEqual(updateProfileSchema.parse({ avatarUrl: `  ${url} ` }), { avatarUrl: url });
  assert.deepEqual(updateProfileSchema.parse({ avatarUrl: '' }), { avatarUrl: '' });
  for (const bad of [
    'http://i.imgur.com/a.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    '//i.imgur.com/a.png',
    'https://usuario:clave@ejemplo.com/a.png',
    'https://ejemplo.com/a b.png',
    `https://ejemplo.com/${'x'.repeat(500)}`,
    'no es un enlace',
  ]) {
    assert.equal(updateProfileSchema.safeParse({ avatarUrl: bad }).success, false, bad);
  }
});

test('esquema de perfil: los campos desconocidos se descartan (email, rol y estado no pasan)', () => {
  const parsed = updateProfileSchema.parse({ bio: 'x', email: 'a@b.es', role: 'owner', isPlatformOwner: true, id: randomUUID() });
  assert.deepEqual(Object.keys(parsed), ['bio']);
});

test('esquema de contraseña: longitud mínima, y la nueva distinta de la actual', () => {
  assert.equal(changePasswordSchema.safeParse({ currentPassword: 'vieja-contraseña-1', newPassword: 'nueva-contraseña-2' }).success, true);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: 'vieja-contraseña-1', newPassword: 'corta' }).success, false);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: 'misma-contraseña-1', newPassword: 'misma-contraseña-1' }).success, false);
  assert.equal(changePasswordSchema.safeParse({ currentPassword: '', newPassword: 'nueva-contraseña-2' }).success, false);
  assert.equal(changePasswordSchema.safeParse({ newPassword: 'nueva-contraseña-2' }).success, false);
});

test('esquema de email: se normaliza y se valida', () => {
  assert.equal(changeEmailSchema.parse({ currentPassword: 'x', email: '  Nuevo@Example.COM ' }).email, 'nuevo@example.com');
  assert.equal(changeEmailSchema.safeParse({ currentPassword: 'x', email: 'no-es-email' }).success, false);
  assert.equal(changeEmailSchema.safeParse({ email: 'a@b.es' }).success, false);
});

// ---------- Controladores: quién puede entrar (con servicio simulado) ----------

const COMMUNITY_ID = randomUUID();
const ID = randomUUID();
const community: Tenant = { kind: 'community', community: { id: COMMUNITY_ID, slug: 'foro', name: 'Foro', status: 'active' } };
const platform: Tenant = { kind: 'platform' };
const auth = (role: AuthContext['role']): AuthContext => ({
  userId: `user-${role}`,
  email: `${role}@example.com`,
  displayName: role,
  avatarUrl: '',
  role,
  canCreateCommunities: false,
  csrfToken: 'x',
});
const requestOf = (tenant: Tenant | undefined, a?: AuthContext, cookie = `${COOKIE}=token-actual`) =>
  ({ tenant, auth: a, headers: { cookie } }) as unknown as AuthRequest;

function recorder() {
  const calls: { method: string; args: unknown[] }[] = [];
  const service = new Proxy(
    {},
    {
      get: (_target, method: string) => async (...args: unknown[]) => {
        calls.push({ method, args });
        return [];
      },
    },
  ) as unknown as AccountService;
  return { service, calls };
}

test('mi cuenta: exige sesión, pero vale en el panel central y en cualquier comunidad, con cualquier rol', async () => {
  const operations: [string, (c: AccountController, r: AuthRequest) => Promise<unknown>][] = [
    ['get', (c, r) => c.get(r)],
    ['updateProfile', (c, r) => c.updateProfile(r, { bio: 'x' })],
    ['changePassword', (c, r) => c.changePassword(r, { currentPassword: 'actual-1234', newPassword: 'nueva-contraseña-2' })],
    ['changeEmail', (c, r) => c.changeEmail(r, { currentPassword: 'actual-1234', email: 'a@example.com' })],
  ];
  for (const [name, run] of operations) {
    const { service, calls } = recorder();
    const controller = new AccountController(service, CONFIG);
    await assert.rejects(run(controller, requestOf(platform)), (e) => e instanceof UnauthorizedException, name);
    await assert.rejects(run(controller, requestOf(community)), (e) => e instanceof UnauthorizedException, name);
    assert.equal(calls.length, 0, name);
    for (const tenant of [platform, community]) {
      for (const role of ['owner', 'user', 'admin', 'member'] as const) {
        await run(controller, requestOf(tenant, auth(role)));
      }
    }
    assert.equal(calls.length, 8, name);
    // Siempre sobre la sesión: el primer argumento es quien hace la petición.
    assert.equal(calls[0]!.args[0], 'user-owner', name);
  }
});

test('mi cuenta: el cambio de contraseña lleva el hash de la sesión actual y exige la cookie', async () => {
  const { service, calls } = recorder();
  const controller = new AccountController(service, CONFIG);
  const body = { currentPassword: 'actual-1234', newPassword: 'nueva-contraseña-2' };
  await controller.changePassword(requestOf(community, auth('member')), body);
  assert.equal(calls[0]!.args[0], 'user-member');
  assert.match(String(calls[0]!.args[1]), /^[0-9a-f]{64}$/);
  await assert.rejects(
    controller.changePassword(requestOf(community, auth('member'), 'otra=cosa'), body),
    (e) => e instanceof UnauthorizedException,
  );
  assert.equal(calls.length, 1);
});

test('mi cuenta: los datos inválidos dan 400 y no llegan al servicio; id y rol no salen del cuerpo', async () => {
  const { service, calls } = recorder();
  const controller = new AccountController(service, CONFIG);
  const req = requestOf(community, auth('member'));
  await assert.rejects(controller.updateProfile(req, {}), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.changeEmail(req, { email: 'x' }), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 0);
  await controller.updateProfile(req, { bio: 'x', id: randomUUID(), userId: 'otro' });
  assert.deepEqual(calls[0]!.args, ['user-member', { bio: 'x' }]);
});

test('perfil público: solo dentro de una comunidad y como miembro; id y paginación se validan', async () => {
  const { service, calls } = recorder();
  const controller = new UsersController(service);
  const runs: [string, (r: AuthRequest) => Promise<unknown>][] = [
    ['profile', (r) => controller.profile(r, ID)],
    ['topics', (r) => controller.topics(r, ID, {})],
    ['posts', (r) => controller.posts(r, ID, {})],
  ];
  for (const [name, run] of runs) {
    for (const req of [requestOf(platform, auth('owner')), requestOf(undefined, auth('admin')), requestOf(platform)]) {
      await assert.rejects(run(req), (e) => e instanceof ForbiddenException, name);
    }
    await assert.rejects(run(requestOf(community)), (e) => e instanceof UnauthorizedException, name);
    for (const role of ['owner', 'user'] as const) {
      await assert.rejects(run(requestOf(community, auth(role))), (e) => e instanceof ForbiddenException, name);
    }
  }
  assert.equal(calls.length, 0);

  const member = requestOf(community, auth('member'));
  await controller.profile(member, ID);
  await controller.topics(member, ID, { limit: '10', offset: '20' });
  const viewer = { communityId: COMMUNITY_ID, userId: 'user-member', isAdmin: false };
  // Antes de profile/topics/posts, el id (o número de miembro) se resuelve a un userId real.
  assert.deepEqual(calls[0]!.args, [viewer, ID]);
  assert.equal(calls[0]!.method, 'resolveMember');
  assert.deepEqual(calls[1]!.args, [viewer, []]);
  assert.equal(calls[1]!.method, 'getProfile');
  assert.deepEqual(calls[2]!.args, [viewer, ID]);
  assert.equal(calls[2]!.method, 'resolveMember');
  assert.deepEqual(calls[3]!.args, [viewer, [], { limit: 10, offset: 20 }]);
  assert.equal(calls[3]!.method, 'listTopics');
  // Un id mal formado se rechaza antes de llegar al servicio: ni siquiera se llama a resolveMember.
  await assert.rejects(controller.profile(member, 'no-es-uuid'), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 4);
  // La paginación inválida se valida después de resolver el id, así que esa llamada sí se hace.
  await assert.rejects(controller.posts(member, ID, { limit: '500' }), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4]!.args, [viewer, ID]);
  assert.equal(calls[4]!.method, 'resolveMember');
  // Un número de miembro (/u23) también se acepta: se valida y llega tal cual a resolveMember.
  await controller.profile(member, '23');
  assert.deepEqual(calls[5]!.args, [viewer, '23']);
  assert.equal(calls[5]!.method, 'resolveMember');
  assert.equal(calls.length, 7);
});

test('directorio: solo miembros de una comunidad; los filtros se validan y llegan como números', async () => {
  const { service, calls } = recorder();
  const controller = new DirectoryController(service);
  await assert.rejects(controller.list(requestOf(platform, auth('owner')), {}), (e) => e instanceof ForbiddenException);
  await assert.rejects(controller.list(requestOf(community), {}), (e) => e instanceof UnauthorizedException);
  await assert.rejects(controller.list(requestOf(community, auth('user')), {}), (e) => e instanceof ForbiddenException);
  assert.equal(calls.length, 0);

  const member = requestOf(community, auth('member'));
  await controller.list(member, { buscar: '  ana ', orden: 'mensajes', dir: 'asc', limit: '10', offset: '20', rol: 'admin' });
  assert.deepEqual(calls[0]!.args, [
    { communityId: COMMUNITY_ID, userId: 'user-member', isAdmin: false },
    { buscar: 'ana', orden: 'mensajes', dir: 'asc', limit: 10, offset: 20, rol: 'admin' },
  ]);
  for (const bad of [{ orden: 'email' }, { dir: 'arriba' }, { rol: 'owner' }, { grupo: 'x' }, { limit: '500' }, { buscar: 'x'.repeat(65) }]) {
    await assert.rejects(controller.list(member, bad), (e) => e instanceof BadRequestException, JSON.stringify(bad));
  }
  assert.ok(directorySchema.safeParse({}).success);
});

// ---------- Con PostgreSQL real ----------

let temp: TempDatabase | undefined;
let skipReason: string | undefined;

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) {
    skipReason = created.skipReason;
    return;
  }
  temp = created.db;
});

after(async () => {
  await temp?.drop();
});

function skipIfNoDb(t: TestContext): boolean {
  if (!skipReason) return false;
  t.skip(skipReason);
  return true;
}

const PASSWORD = 'contraseña-segura-1';
const NEW_PASSWORD = 'otra-contraseña-segura-2';
let counter = 0;

interface Site {
  tenant: Tenant;
  communityId: string;
  adminId: string;
  memberId: string;
  otherId: string;
  forumId: string;
  auth: AuthService;
  account: AccountController;
  users: UsersController;
  forum: ForumController;
  access: AccessController;
  as: (who: 'admin' | 'member' | 'other') => AuthRequest;
}

/** Comunidad real con un administrador y dos miembros que se registran de verdad. */
async function site(): Promise<Site> {
  const pool = temp!.pool;
  const n = ++counter;
  const hasher = new PasswordHasher({ memoryCost: 8, timeCost: 1 });
  const authService = new AuthService(pool, hasher, { sessionTtlSeconds: 3600 });
  const created = await createCommunity(pool, { slug: `cuenta-${n}`, name: `Cuenta ${n}`, host: `cuenta-${n}.test` });
  assert.ok(created.ok);
  const tenant: Tenant = { kind: 'community', community: created.community };

  const ids: Record<string, string> = {};
  for (const who of ['admin', 'member', 'other'] as const) {
    const session = await authService.register(tenant, { email: `${who}${n}@example.com`, displayName: `${who} ${n}`, password: PASSWORD });
    ids[who] = session.auth.userId;
  }
  await temp!.pool.query(`UPDATE memberships SET role = 'admin' WHERE community_id = $1 AND user_id = $2`, [created.community.id, ids.admin]);

  const accountService = new AccountService(pool, hasher);
  const forumService = new ForumService(pool);
  const forum = new ForumController(forumService);
  const access = new AccessController(new AccessService(pool));
  const contexts = {
    admin: { ...auth('admin'), userId: ids.admin! },
    member: { ...auth('member'), userId: ids.member! },
    other: { ...auth('member'), userId: ids.other! },
  };
  const as = (who: 'admin' | 'member' | 'other') => requestOf(tenant, contexts[who]);

  const { category } = (await forum.createCategory(as('admin'), { name: 'General' })) as { category: { id: string } };
  const { forum: f } = (await forum.createForum(as('admin'), { categoryId: category.id, name: 'Charla' })) as { forum: { id: string } };

  return {
    tenant,
    communityId: created.community.id,
    adminId: ids.admin!,
    memberId: ids.member!,
    otherId: ids.other!,
    forumId: f.id,
    auth: authService,
    account: new AccountController(accountService, CONFIG),
    users: new UsersController(accountService),
    forum,
    access,
    as,
  };
}

const NOT_FOUND = (e: unknown) => e instanceof NotFoundException;
const FORBIDDEN = (e: unknown) => e instanceof ForbiddenException;

test('mi cuenta: editar el perfil es global y se ve igual en cualquier comunidad y en el panel', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { account } = (await s.account.updateProfile(s.as('member'), {
    displayName: 'Nombre público',
    bio: 'Mi biografía',
    signature: '-- firma',
  })) as { account: { displayName: string; bio: string; signature: string; email: string } };
  assert.deepEqual([account.displayName, account.bio, account.signature], ['Nombre público', 'Mi biografía', '-- firma']);
  assert.equal(account.email, `member${counter}@example.com`);

  // Desde otra comunidad a la que también pertenezca.
  const second = await createCommunity(temp!.pool, { slug: `cuenta-extra-${counter}`, name: 'Extra', host: `extra-${counter}.test` });
  assert.ok(second.ok);
  await addMembership(temp!.pool, second.community.id, s.memberId, 'member');
  const inSecond = requestOf({ kind: 'community', community: second.community }, { ...auth('member'), userId: s.memberId });
  assert.equal(((await s.account.get(inSecond)) as { account: { bio: string } }).account.bio, 'Mi biografía');
  const inPanel = requestOf(platform, { ...auth('user'), userId: s.memberId });
  assert.equal(((await s.account.get(inPanel)) as { account: { signature: string } }).account.signature, '-- firma');

  // El avatar es un enlace que se guarda tal cual y se ve en el perfil público.
  const avatar = 'https://i.imgur.com/goblin.png';
  await s.account.updateProfile(s.as('member'), { avatarUrl: avatar });
  const { profile } = (await s.users.profile(s.as('admin'), s.memberId)) as { profile: { avatarUrl: string } };
  assert.equal(profile.avatarUrl, avatar);
  await s.account.updateProfile(s.as('member'), { avatarUrl: '' });
  assert.equal(((await s.account.get(inPanel)) as { account: { avatarUrl: string } }).account.avatarUrl, '');
});

test('biblioteca de códigos: de la cuenta, en cualquier comunidad; nadie ve los de otro', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { snippet } = (await s.account.createSnippet(s.as('member'), { name: 'Ficha', body: '<div id="Food">x</div>' })) as {
    snippet: { id: string; name: string };
  };
  assert.equal(snippet.name, 'Ficha');
  const listed = (await s.account.listSnippets(s.as('member'))) as { snippets: { id: string; body: string }[] };
  assert.deepEqual(listed.snippets.map((x) => x.body), ['<div id="Food">x</div>']);
  // Otra persona no los ve ni los toca.
  assert.deepEqual(((await s.account.listSnippets(s.as('admin'))) as { snippets: unknown[] }).snippets, []);
  await assert.rejects(s.account.deleteSnippet(s.as('admin'), snippet.id), (e) => e instanceof NotFoundException);
  const { snippet: renamed } = (await s.account.updateSnippet(s.as('member'), snippet.id, { name: 'Ficha 2' })) as {
    snippet: { name: string };
  };
  assert.equal(renamed.name, 'Ficha 2');
  await s.account.deleteSnippet(s.as('member'), snippet.id);
  assert.deepEqual(((await s.account.listSnippets(s.as('member'))) as { snippets: unknown[] }).snippets, []);
});

test('contraseña: la actual debe ser correcta; al cambiarla se cierran las demás sesiones y sigue la actual', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const email = `member${counter}@example.com`;
  const current = await s.auth.login(s.tenant, { email, password: PASSWORD });
  const other = await s.auth.login(s.tenant, { email, password: PASSWORD });
  const panel = await s.auth.login(platform, { email, password: PASSWORD });
  const cookieOf = (token: string) => `${COOKIE}=${token}`;
  const req = requestOf(s.tenant, { ...auth('member'), userId: s.memberId }, cookieOf(current.token));

  // Contraseña actual incorrecta: 403 y no cambia nada.
  await assert.rejects(s.account.changePassword(req, { currentPassword: 'no-es-la-actual-1', newPassword: NEW_PASSWORD }), FORBIDDEN);
  assert.ok(await s.auth.resolve(s.tenant, other.token));

  await s.account.changePassword(req, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
  assert.ok(await s.auth.resolve(s.tenant, current.token), 'la sesión actual continúa');
  assert.equal(await s.auth.resolve(s.tenant, other.token), null, 'otra sesión del mismo foro se cierra');
  assert.equal(await s.auth.resolve(platform, panel.token), null, 'la del panel central también');

  // La contraseña vieja ya no sirve y la nueva sí.
  await assert.rejects(s.auth.login(s.tenant, { email, password: PASSWORD }), (e) => e instanceof UnauthorizedException);
  await s.auth.login(s.tenant, { email, password: NEW_PASSWORD });
  // No toca las sesiones de otras personas.
  const adminSession = await s.auth.login(s.tenant, { email: `admin${counter}@example.com`, password: PASSWORD });
  await s.account.changePassword(req, { currentPassword: NEW_PASSWORD, newPassword: 'una-tercera-contraseña-3' });
  assert.ok(await s.auth.resolve(s.tenant, adminSession.token));
});

test('email: pide la contraseña, rechaza el mismo y los repetidos, y el nuevo sirve para entrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const req = s.as('member');
  const old = `member${counter}@example.com`;
  const taken = `other${counter}@example.com`;
  await assert.rejects(s.account.changeEmail(req, { currentPassword: 'no-es-la-actual-1', email: 'nuevo@example.com' }), FORBIDDEN);
  await assert.rejects(s.account.changeEmail(req, { currentPassword: PASSWORD, email: old }), (e) => e instanceof BadRequestException);
  await assert.rejects(s.account.changeEmail(req, { currentPassword: PASSWORD, email: taken }), (e) => e instanceof ConflictException);

  const fresh = `nuevo-${counter}@example.com`;
  const { account } = (await s.account.changeEmail(req, { currentPassword: PASSWORD, email: fresh.toUpperCase() })) as { account: { email: string } };
  assert.equal(account.email, fresh);
  await s.auth.login(s.tenant, { email: fresh, password: PASSWORD });
  await assert.rejects(s.auth.login(s.tenant, { email: old, password: PASSWORD }), (e) => e instanceof UnauthorizedException);
});

test('perfil público: datos, rol, comunidades y sin email; solo miembros de esta comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  await s.account.updateProfile(s.as('member'), { bio: 'Bio pública', signature: 'Firma' });
  const { profile } = (await s.users.profile(s.as('other'), s.memberId)) as { profile: Record<string, any> };
  assert.equal(profile.id, s.memberId);
  assert.equal(profile.bio, 'Bio pública');
  assert.equal(profile.signature, 'Firma');
  assert.equal(profile.role, 'member');
  assert.equal(profile.isSelf, false);
  assert.equal('email' in profile, false);
  assert.equal(JSON.stringify(profile).includes('@example.com'), false, 'el email no aparece en ningún sitio');
  assert.deepEqual(profile.stats, { topics: 0, posts: 0 });
  assert.deepEqual(profile.communities.memberOf.map((c: { slug: string }) => c.slug), [`cuenta-${counter}`]);
  assert.equal(((await s.users.profile(s.as('member'), s.memberId)) as { profile: { isSelf: boolean } }).profile.isSelf, true);
  assert.equal(((await s.users.profile(s.as('member'), s.adminId)) as { profile: { role: string } }).profile.role, 'admin');

  // Dirección corta: el número de miembro de esta comunidad (/u2) lleva al mismo perfil.
  assert.ok(Number.isInteger(profile.memberNumber) && profile.memberNumber > 0);
  const byNumber = (await s.users.profile(s.as('other'), String(profile.memberNumber))) as { profile: { id: string } };
  assert.equal(byNumber.profile.id, s.memberId);
  await assert.rejects(s.users.profile(s.as('other'), '999999'), NOT_FOUND);

  // Alguien que no es miembro de esta comunidad no tiene perfil aquí, ni siquiera existiendo.
  const stranger = await site();
  await assert.rejects(s.users.profile(s.as('member'), stranger.memberId), NOT_FOUND);
  await assert.rejects(s.users.topics(s.as('member'), stranger.memberId, {}), NOT_FOUND);
  await assert.rejects(s.users.posts(s.as('member'), stranger.memberId, {}), NOT_FOUND);
  await assert.rejects(s.users.profile(s.as('member'), randomUUID()), NOT_FOUND);
  // Una cuenta desactivada tampoco.
  await temp!.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [s.otherId]);
  await assert.rejects(s.users.profile(s.as('member'), s.otherId), NOT_FOUND);
});

test('perfil público: contadores y listas no revelan temas que quien mira no puede abrir', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const open = await s.forum.createTopic(s.as('member'), s.forumId, { title: 'Público', body: 'uno' });
  const secret = await s.forum.createTopic(s.as('member'), s.forumId, { title: 'Reservado', body: 'dos' });
  await s.forum.createPost(s.as('other'), open.topic.id, { body: 'respuesta de otro' });
  await s.forum.createPost(s.as('member'), open.topic.id, { body: 'respuesta mía' });
  await s.access.setTopicAccess(s.as('admin'), secret.topic.id, { access: 'private', visibility: 'secret' });

  const view = async (who: 'admin' | 'member' | 'other') =>
    (await s.users.profile(s.as(who), s.memberId)) as { profile: { stats: { topics: number; posts: number } } };
  // El administrador y el propio autor ven los 2 temas y 3 mensajes; otro miembro, solo lo público.
  assert.deepEqual((await view('admin')).profile.stats, { topics: 2, posts: 3 });
  assert.deepEqual((await view('member')).profile.stats, { topics: 2, posts: 3 });
  assert.deepEqual((await view('other')).profile.stats, { topics: 1, posts: 2 });

  const titles = async (who: 'admin' | 'member' | 'other') =>
    ((await s.users.topics(s.as(who), s.memberId, {})) as { topics: { title: string }[] }).topics.map((x) => x.title).sort();
  assert.deepEqual(await titles('other'), ['Público']);
  assert.deepEqual(await titles('member'), ['Público', 'Reservado']);
  const posts = (await s.users.posts(s.as('other'), s.memberId, {})) as { posts: { topicTitle: string; excerpt: string }[] };
  assert.deepEqual(posts.posts.map((p) => p.excerpt).sort(), ['respuesta mía', 'uno']);

  // Dar permiso al otro miembro sobre el tema reservado lo hace visible en el perfil.
  await s.access.setRule(s.as('admin'), { userId: s.otherId, topicId: secret.topic.id, permission: 'forum.read', allowed: true });
  assert.deepEqual(await titles('other'), ['Público', 'Reservado']);
  assert.deepEqual((await view('other')).profile.stats, { topics: 2, posts: 3 });
});

test('perfil público: un foro secreto esconde también los temas públicos que contiene', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  await s.forum.createTopic(s.as('member'), s.forumId, { title: 'Dentro', body: 'x' });
  await s.access.setForumAccess(s.as('admin'), s.forumId, { access: 'private', visibility: 'secret' });
  const stats = async (who: 'admin' | 'other') =>
    ((await s.users.profile(s.as(who), s.memberId)) as { profile: { stats: unknown } }).profile.stats;
  assert.deepEqual(await stats('other'), { topics: 0, posts: 0 });
  assert.deepEqual(await stats('admin'), { topics: 1, posts: 1 });
  assert.deepEqual(((await s.users.topics(s.as('other'), s.memberId, {})) as { topics: unknown[] }).topics, []);
  assert.deepEqual(((await s.users.posts(s.as('other'), s.memberId, {})) as { posts: unknown[] }).posts, []);
});

test('dos pasos desde Mi cuenta: configurar con la contraseña, activar con un código, quitar con contraseña y código', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const me = s.as('member');
  assert.deepEqual(await s.account.twoFactor(me), { enabled: false, recoveryCodesLeft: 0 });
  await assert.rejects(s.account.twoFactorSetup(me, { currentPassword: 'no-es-la-buena' }), FORBIDDEN);

  const { secret, uri } = (await s.account.twoFactorSetup(me, { currentPassword: PASSWORD })) as { secret: string; uri: string };
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.ok(uri.startsWith('otpauth://totp/'));
  await assert.rejects(s.account.twoFactorEnable(me, { code: '12345' }), (e) => e instanceof BadRequestException);
  await assert.rejects(s.account.twoFactorEnable(me, { code: '000000' }), (e) => e instanceof BadRequestException);

  const first = totpCode(secret, totpStep(Date.now()));
  const { recoveryCodes } = (await s.account.twoFactorEnable(me, { code: first })) as { recoveryCodes: string[] };
  assert.equal(recoveryCodes.length, 10);
  assert.deepEqual(await s.account.twoFactor(me), { enabled: true, recoveryCodesLeft: 10 });
  // Ya activa: ni otra configuración ni otra activación.
  await assert.rejects(s.account.twoFactorSetup(me, { currentPassword: PASSWORD }), (e) => e instanceof ConflictException);

  // Quitarla: el primer código ya se usó al activarla; con uno de recuperación sí.
  await assert.rejects(s.account.twoFactorDisable(me, { currentPassword: PASSWORD, code: first }), FORBIDDEN);
  await s.account.twoFactorDisable(me, { currentPassword: PASSWORD, code: recoveryCodes[0]! });
  assert.deepEqual(await s.account.twoFactor(me), { enabled: false, recoveryCodesLeft: 0 });
});

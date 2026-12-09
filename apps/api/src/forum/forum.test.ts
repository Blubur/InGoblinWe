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
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, type TempDatabase } from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import type { Tenant } from '../tenant/tenant';
import { ForumController } from './forum.controller';
import { DiceService } from './dice.service';
import { ForumService } from './forum.service';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import {
  accessSchema,
  ruleSchema,
  createCategorySchema,
  createForumSchema,
  createPostSchema,
  createTopicSchema,
  pageSchema,
  updateCategorySchema,
  updateForumSchema,
  updateTopicSchema,
} from './schemas';

loadRootEnv();

// ---------- Esquemas (no necesitan base de datos) ----------

test('esquemas: recortan espacios y rechazan lo vacío o demasiado largo', () => {
  assert.equal(createCategorySchema.parse({ name: '  General ' }).name, 'General');
  assert.equal(createCategorySchema.safeParse({ name: '   ' }).success, false);
  assert.equal(createCategorySchema.safeParse({ name: 'x'.repeat(101) }).success, false);
  assert.equal(createTopicSchema.safeParse({ title: 'x'.repeat(201), body: 'ok' }).success, false);
  assert.equal(createTopicSchema.safeParse({ title: 'ok', body: '   ' }).success, false);
  assert.equal(createPostSchema.safeParse({ body: 'x'.repeat(100_001) }).success, false);
  assert.equal(createPostSchema.safeParse({ body: 'x'.repeat(100_000) }).success, true);
});

test('esquemas: los cambios deben traer al menos un campo y los ids deben ser uuid', () => {
  assert.equal(updateCategorySchema.safeParse({}).success, false);
  assert.equal(updateForumSchema.safeParse({}).success, false);
  assert.equal(updateForumSchema.safeParse({ isLocked: false }).success, true);
  assert.equal(updateForumSchema.safeParse({ isLocked: 'si' }).success, false);
  // Iconos: un nombre (se pasa a minúsculas); vacío lo quita; nada de HTML ni rutas.
  assert.deepEqual(updateForumSchema.parse({ icon: ' Dados ' }), { icon: 'dados' });
  assert.deepEqual(updateForumSchema.parse({ icon: '' }), { icon: '' });
  assert.equal(updateForumSchema.safeParse({ icon: '<svg>' }).success, false);
  assert.equal(updateForumSchema.safeParse({ icon: 'icons/x' }).success, false);
  assert.equal(updateForumSchema.safeParse({ icon: 'x'.repeat(65) }).success, false);
  assert.equal(updateTopicSchema.safeParse({}).success, false);
  assert.equal(updateTopicSchema.safeParse({ isPinned: true }).success, true);
  assert.equal(updateTopicSchema.safeParse({ isLocked: 1 }).success, false);
  assert.equal(updateTopicSchema.safeParse({ title: '   ' }).success, false);
  assert.equal(updateTopicSchema.safeParse({ title: 'x'.repeat(201) }).success, false);
  assert.deepEqual(Object.keys(updateTopicSchema.parse({ isLocked: true, forumId: 'x' })), ['isLocked']);
  assert.equal(createForumSchema.safeParse({ categoryId: 'no-es-uuid', name: 'x' }).success, false);
  assert.equal(createForumSchema.safeParse({ categoryId: randomUUID(), name: 'x', position: 1.5 }).success, false);
});

test('esquemas: los campos desconocidos se descartan (communityId y authorId no pasan)', () => {
  const parsed = createTopicSchema.parse({ title: 'T', body: 'B', communityId: randomUUID(), authorId: randomUUID() });
  assert.deepEqual(Object.keys(parsed).sort(), ['body', 'title']);
});

test('esquema de paginación: convierte texto en número y acota', () => {
  assert.deepEqual(pageSchema.parse({ limit: '20', offset: '40' }), { limit: 20, offset: 40 });
  assert.deepEqual(pageSchema.parse({}), {});
  for (const bad of [{ limit: '0' }, { limit: '101' }, { limit: 'abc' }, { offset: '-1' }, { limit: '1.5' }]) {
    assert.equal(pageSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

// ---------- Controlador: quién puede qué (con servicio simulado) ----------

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
const requestOf = (tenant: Tenant | undefined, a?: AuthContext) => ({ tenant, auth: a }) as unknown as AuthRequest;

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
  ) as unknown as ForumService;
  return { controller: new ForumController(service), calls };
}

type Operation = [name: string, run: (c: ForumController, r: AuthRequest) => Promise<unknown>];
const operations: Operation[] = [
  ['listCategories', (c, r) => c.listCategories(r)],
  ['createCategory', (c, r) => c.createCategory(r, { name: 'Cat' })],
  ['updateCategory', (c, r) => c.updateCategory(r, ID, { name: 'Nueva' })],
  ['deleteCategory', (c, r) => c.deleteCategory(r, ID)],
  ['listForums', (c, r) => c.listForums(r)],
  ['createForum', (c, r) => c.createForum(r, { categoryId: ID, name: 'Foro' })],
  ['updateForum', (c, r) => c.updateForum(r, ID, { isLocked: true })],
  ['deleteForum', (c, r) => c.deleteForum(r, ID)],
  ['listTopics', (c, r) => c.listTopics(r, ID, {})],
  ['createTopic', (c, r) => c.createTopic(r, ID, { title: 'T', body: 'B' })],
  ['getTopic', (c, r) => c.getTopic(r, ID)],
  ['updateTopic', (c, r) => c.updateTopic(r, ID, { isPinned: true })],
  ['markRead', (c, r) => c.markRead(r, ID, { postId: ID })],
  ['markAllRead', (c, r) => c.markAllRead(r)],
  ['postPosition', (c, r) => c.postPosition(r, ID)],
  ['postRevisions', (c, r) => c.postRevisions(r, ID)],
  ['setSubscription', (c, r) => c.setSubscription(r, ID, { subscribed: true })],
  ['moveTopic', (c, r) => c.moveTopic(r, ID, { forumId: ID })],
  ['splitTopic', (c, r) => c.splitTopic(r, ID, { postIds: [ID], title: 'T' })],
  ['mergeTopic', (c, r) => c.mergeTopic(r, ID, { targetTopicId: ID })],
  ['listNotifications', (c, r) => c.listNotifications(r, {})],
  ['unreadNotifications', (c, r) => c.unreadNotifications(r)],
  ['markNotificationRead', (c, r) => c.markNotificationRead(r, ID)],
  ['markAllNotificationsRead', (c, r) => c.markAllNotificationsRead(r)],
  ['listPrefixes', (c, r) => c.listPrefixes(r)],
  ['createPrefix', (c, r) => c.createPrefix(r, { name: 'P' })],
  ['updatePrefix', (c, r) => c.updatePrefix(r, ID, { name: 'P' })],
  ['deletePrefix', (c, r) => c.deletePrefix(r, ID)],
  ['getPoll', (c, r) => c.getPoll(r, ID)],
  ['vote', (c, r) => c.vote(r, ID, { optionIds: [ID] })],
  ['mentionNames', (c, r) => c.mentionNames(r)],
  ['listCharacters', (c, r) => c.listCharacters(r)],
  ['getCharacter', (c, r) => c.getCharacter(r, ID)],
  ['createCharacter', (c, r) => c.createCharacter(r, { name: 'P' })],
  ['updateCharacter', (c, r) => c.updateCharacter(r, ID, { name: 'P' })],
  ['deleteCharacter', (c, r) => c.deleteCharacter(r, ID)],
  ['listProfileFields', (c, r) => c.listProfileFields(r)],
  ['createProfileField', (c, r) => c.createProfileField(r, { name: 'Raza', kind: 'short_text', appliesTo: 'character' })],
  ['updateProfileField', (c, r) => c.updateProfileField(r, ID, { name: 'Raza' })],
  ['deleteProfileField', (c, r) => c.deleteProfileField(r, ID)],
  ['setMyFields', (c, r) => c.setMyFields(r, { values: {} })],
  ['userFields', (c, r) => c.userFields(r, ID)],
  ['characterFields', (c, r) => c.characterFields(r, ID)],
  ['setCharacterFields', (c, r) => c.setCharacterFields(r, ID, { values: {} })],
  ['listPosts', (c, r) => c.listPosts(r, ID, {})],
  ['createPost', (c, r) => c.createPost(r, ID, { body: 'B' })],
  ['editPost', (c, r) => c.editPost(r, ID, { body: 'B' })],
  ['deletePost', (c, r) => c.deletePost(r, ID)],
];

test('controlador: fuera de una comunidad no se puede nada, ni siendo owner', async () => {
  for (const [name, run] of operations) {
    const { controller, calls } = recorder();
    for (const req of [requestOf(platform, auth('owner')), requestOf(undefined, auth('admin')), requestOf(platform)]) {
      await assert.rejects(run(controller, req), (e) => e instanceof ForbiddenException, name);
    }
    assert.equal(calls.length, 0, `${name} no debe llegar al servicio`);
  }
});

test('controlador: no hay invitados (sin sesión es 401) ni sirven roles del panel central', async () => {
  for (const [name, run] of operations) {
    const { controller, calls } = recorder();
    await assert.rejects(run(controller, requestOf(community)), (e) => e instanceof UnauthorizedException, name);
    for (const role of ['owner', 'user'] as const) {
      await assert.rejects(run(controller, requestOf(community, auth(role))), (e) => e instanceof ForbiddenException, name);
    }
    assert.equal(calls.length, 0, name);
  }
});

test('controlador: un miembro y un administrador llegan al servicio con su Viewer (la comunidad sale del host)', async () => {
  for (const role of ['member', 'admin'] as const) {
    for (const [name, run] of operations) {
      const { controller, calls } = recorder();
      await run(controller, requestOf(community, auth(role)));
      assert.equal(calls.length, 1, `${role} ${name}`);
      assert.deepEqual(calls[0]!.args[0], { communityId: COMMUNITY_ID, userId: `user-${role}`, isAdmin: role === 'admin' }, name);
    }
  }
});

test('controlador: la comunidad y el autor nunca salen del cuerpo', async () => {
  const { controller, calls } = recorder();
  const req = requestOf(community, auth('member'));
  const otherCommunity = randomUUID();
  await controller.createTopic(req, ID, { title: 'T', body: 'B', communityId: otherCommunity, authorId: 'otro' });
  await controller.createPost(req, ID, { body: 'B', communityId: otherCommunity, authorId: 'otro' });
  const viewer = { communityId: COMMUNITY_ID, userId: 'user-member', isAdmin: false };
  assert.deepEqual(calls[0]!.args, [viewer, ID, { title: 'T', body: 'B' }]);
  assert.deepEqual(calls[1]!.args, [viewer, ID, { body: 'B' }]);
});

test('controlador: los datos inválidos dan 400 y no llegan al servicio', async () => {
  const { controller, calls } = recorder();
  const admin = requestOf(community, auth('admin'));
  await assert.rejects(controller.createForum(admin, { name: 123 }), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.updateForum(admin, ID, {}), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.deleteForum(admin, 'no-es-uuid'), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 0);
});

test('controlador: ids y paginación inválidos dan 400, y la paginación llega como números', async () => {
  const { controller, calls } = recorder();
  const member = requestOf(community, auth('member'));
  await assert.rejects(controller.getTopic(member, 'x'), (e) => e instanceof BadRequestException);
  await assert.rejects(controller.listTopics(member, ID, { limit: '500' }), (e) => e instanceof BadRequestException);
  assert.equal(calls.length, 0);
  await controller.listPosts(member, ID, { limit: '10', offset: '20' });
  assert.deepEqual(calls[0]!.args.slice(1), [ID, { limit: 10, offset: 20 }]);
});

// ---------- Esquemas de grupos, reglas y acceso ----------

test('esquema de reglas: sujeto único, un solo ámbito y permisos de comunidad sin ámbito', () => {
  const g = randomUUID();
  const u = randomUUID();
  const f = randomUUID();
  const c = randomUUID();
  assert.equal(ruleSchema.safeParse({ groupId: g, forumId: f, permission: 'forum.reply', allowed: true }).success, true);
  assert.equal(ruleSchema.safeParse({ userId: u, permission: 'forum.lock', allowed: false }).success, true);
  assert.equal(ruleSchema.safeParse({ permission: 'forum.reply', allowed: true }).success, false, 'sin sujeto');
  assert.equal(ruleSchema.safeParse({ groupId: g, userId: u, permission: 'forum.reply', allowed: true }).success, false, 'dos sujetos');
  assert.equal(ruleSchema.safeParse({ groupId: g, forumId: f, categoryId: c, permission: 'forum.reply', allowed: true }).success, false, 'dos ámbitos');
  assert.equal(ruleSchema.safeParse({ groupId: g, permission: 'forum.vuela', allowed: true }).success, false, 'permiso desconocido');
  assert.equal(ruleSchema.safeParse({ groupId: g, forumId: f, permission: 'groups.manage', allowed: true }).success, false, 'solo comunidad');
  assert.equal(ruleSchema.safeParse({ groupId: g, permission: 'forum.reply', allowed: 'si' }).success, false);
});

test('esquema de acceso: lo secreto tiene que ser privado', () => {
  assert.equal(accessSchema.safeParse({ access: 'private', visibility: 'secret' }).success, true);
  assert.equal(accessSchema.safeParse({ access: 'private', visibility: 'visible' }).success, true);
  assert.equal(accessSchema.safeParse({ access: 'public', visibility: 'visible' }).success, true);
  assert.equal(accessSchema.safeParse({ access: 'public', visibility: 'secret' }).success, false);
  assert.equal(accessSchema.safeParse({ access: 'abierto', visibility: 'visible' }).success, false);
});

// ---------- Servicio y controlador con PostgreSQL real ----------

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

let counter = 0;

interface Site {
  communityId: string;
  adminId: string;
  memberId: string;
  otherId: string;
  service: ForumService;
  controller: ForumController;
  access: AccessController;
  as: (role: 'admin' | 'member' | 'other') => AuthRequest;
}

/** Comunidad real con un administrador y un miembro. */
async function site(): Promise<Site> {
  const n = ++counter;
  const user = async (label: string): Promise<string> => {
    const r = await temp!.pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
      [`${label}${n}@example.com`, `${label} ${n}`],
    );
    return r.rows[0]!.id;
  };
  const adminId = await user('admin');
  const memberId = await user('miembro');
  const otherId = await user('otro');
  const created = await createCommunity(temp!.pool, { slug: `foro-${n}`, name: `Foro ${n}`, host: `foro-${n}.test` });
  assert.ok(created.ok);
  await addMembership(temp!.pool, created.community.id, adminId, 'admin');
  await addMembership(temp!.pool, created.community.id, memberId, 'member');
  await addMembership(temp!.pool, created.community.id, otherId, 'member');
  const service = new ForumService(temp!.pool);
  const tenant: Tenant = { kind: 'community', community: created.community };
  const contexts = {
    admin: { ...auth('admin'), userId: adminId },
    member: { ...auth('member'), userId: memberId },
    other: { ...auth('member'), userId: otherId },
  };
  return {
    communityId: created.community.id,
    adminId,
    memberId,
    otherId,
    service,
    controller: new ForumController(service),
    access: new AccessController(new AccessService(temp!.pool)),
    as: (role) => requestOf(tenant, contexts[role]),
  };
}

test('flujo completo: el administrador monta el foro y los miembros participan', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();

  const { category } = (await s.controller.createCategory(s.as('admin'), { name: 'General' })) as {
    category: { id: string };
  };
  const { forum } = (await s.controller.createForum(s.as('admin'), { categoryId: category.id, name: 'Charla' })) as {
    forum: { id: string };
  };
  const created = await s.controller.createTopic(s.as('member'), forum.id, { title: 'Hola', body: 'Primer mensaje' });
  assert.equal(created.topic.authorId, s.memberId);
  assert.equal(created.topic.authorName, `miembro ${counter}`);

  const { post } = await s.controller.createPost(s.as('admin'), created.topic.id, { body: 'Bienvenida' });
  assert.equal(post.authorId, s.adminId);

  const { topic } = await s.controller.getTopic(s.as('member'), created.topic.id);
  assert.equal(topic.replyCount, 1);
  const { posts } = await s.controller.listPosts(s.as('member'), created.topic.id, { limit: '10' });
  assert.deepEqual(
    posts.map((p) => p.body),
    ['Primer mensaje', 'Bienvenida'],
  );
  const { topics } = await s.controller.listTopics(s.as('member'), forum.id, {});
  assert.equal(topics.length, 1);
  assert.equal((await s.controller.listForums(s.as('member'))).forums[0]?.topicCount, 1);
});

test('aislamiento de punta a punta: lo de una comunidad no existe para la otra', async (t) => {
  if (skipIfNoDb(t)) return;
  const a = await site();
  const b = await site();
  const { category } = (await b.controller.createCategory(b.as('admin'), { name: 'Privada' })) as {
    category: { id: string };
  };
  const { forum } = (await b.controller.createForum(b.as('admin'), { categoryId: category.id, name: 'Secreto' })) as {
    forum: { id: string };
  };
  const { topic } = await b.controller.createTopic(b.as('member'), forum.id, { title: 'Solo B', body: 'texto' });

  // Desde A, con ids de B: todo da 404 y las listas no muestran nada de B.
  assert.deepEqual((await a.controller.listCategories(a.as('admin'))).categories, []);
  assert.deepEqual((await a.controller.listForums(a.as('admin'))).forums, []);
  const notFound = (e: unknown) => e instanceof NotFoundException;
  await assert.rejects(a.controller.getTopic(a.as('admin'), topic.id), notFound);
  await assert.rejects(a.controller.listPosts(a.as('admin'), topic.id, {}), notFound);
  await assert.rejects(a.controller.listTopics(a.as('admin'), forum.id, {}), notFound);
  await assert.rejects(a.controller.createTopic(a.as('member'), forum.id, { title: 'x', body: 'x' }), notFound);
  await assert.rejects(a.controller.createPost(a.as('member'), topic.id, { body: 'x' }), notFound);
  await assert.rejects(a.controller.updateForum(a.as('admin'), forum.id, { name: 'hackeado' }), notFound);
  await assert.rejects(a.controller.deleteCategory(a.as('admin'), category.id), notFound);
  await assert.rejects(a.controller.createForum(a.as('admin'), { categoryId: category.id, name: 'x' }), notFound);
  assert.equal((await b.controller.listForums(b.as('member'))).forums[0]?.name, 'Secreto');
});

test('servicio: borrar con contenido da 409, y los bloqueos dan 403', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { category } = (await s.controller.createCategory(s.as('admin'), { name: 'General' })) as {
    category: { id: string };
  };
  const { forum } = (await s.controller.createForum(s.as('admin'), { categoryId: category.id, name: 'Foro' })) as {
    forum: { id: string };
  };
  await assert.rejects(s.controller.deleteCategory(s.as('admin'), category.id), (e) => e instanceof ConflictException);

  const { topic } = await s.controller.createTopic(s.as('member'), forum.id, { title: 'T', body: 'B' });
  await assert.rejects(s.controller.deleteForum(s.as('admin'), forum.id), (e) => e instanceof ConflictException);

  await s.controller.updateForum(s.as('admin'), forum.id, { isLocked: true });
  const forbidden = (e: unknown) => e instanceof ForbiddenException;
  await assert.rejects(s.controller.createTopic(s.as('member'), forum.id, { title: 'x', body: 'x' }), forbidden);
  await assert.rejects(s.controller.createPost(s.as('member'), topic.id, { body: 'x' }), forbidden);
  await s.controller.updateForum(s.as('admin'), forum.id, { isLocked: false });
  await s.controller.createPost(s.as('member'), topic.id, { body: 'ya se puede' });

  await temp!.pool.query(`UPDATE topics SET is_locked = true WHERE id = $1`, [topic.id]);
  await assert.rejects(s.controller.createPost(s.as('member'), topic.id, { body: 'x' }), forbidden);
});

test('servicio: quien no es miembro de la comunidad no puede escribir aunque llegue a la función', async (t) => {
  if (skipIfNoDb(t)) return;
  const a = await site();
  const b = await site();
  const { category } = (await a.controller.createCategory(a.as('admin'), { name: 'General' })) as {
    category: { id: string };
  };
  const { forum } = (await a.controller.createForum(a.as('admin'), { categoryId: category.id, name: 'Foro' })) as {
    forum: { id: string };
  };
  // Se salta el controlador a propósito: un miembro de B como autor en A lo para la base de datos.
  await assert.rejects(
    a.service.createTopic({ communityId: a.communityId, userId: b.memberId, isAdmin: false }, forum.id, { title: 'x', body: 'x' }),
    (e) => e instanceof ForbiddenException,
  );
  assert.deepEqual((await a.controller.listTopics(a.as('admin'), forum.id, {})).topics, []);
});

// ---------- Permisos, grupos y secretos de punta a punta ----------

const FORBIDDEN = (e: unknown) => e instanceof ForbiddenException;
const BAD_REQUEST = (e: unknown) => e instanceof BadRequestException;
const NOT_FOUND = (e: unknown) => e instanceof NotFoundException;

async function structure(s: Site): Promise<{ categoryId: string; forumId: string }> {
  const { category } = (await s.controller.createCategory(s.as('admin'), { name: 'General' })) as { category: { id: string } };
  const { forum } = (await s.controller.createForum(s.as('admin'), { categoryId: category.id, name: 'Charla' })) as { forum: { id: string } };
  return { categoryId: category.id, forumId: forum.id };
}

test('permisos por defecto: un miembro participa pero no gestiona estructura, grupos ni acceso', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { categoryId, forumId } = await structure(s);
  const member = s.as('member');
  await assert.rejects(s.controller.createCategory(member, { name: 'X' }), FORBIDDEN);
  await assert.rejects(s.controller.updateCategory(member, categoryId, { name: 'X' }), FORBIDDEN);
  await assert.rejects(s.controller.deleteCategory(member, categoryId), FORBIDDEN);
  await assert.rejects(s.controller.createForum(member, { categoryId, name: 'X' }), FORBIDDEN);
  await assert.rejects(s.controller.updateForum(member, forumId, { isLocked: true }), FORBIDDEN);
  await assert.rejects(s.controller.updateForum(member, forumId, { name: 'X' }), FORBIDDEN);
  await assert.rejects(s.controller.deleteForum(member, forumId), FORBIDDEN);
  await assert.rejects(s.access.listGroups(member), FORBIDDEN);
  await assert.rejects(s.access.createGroup(member, { name: 'G' }), FORBIDDEN);
  await assert.rejects(s.access.listRules(member), FORBIDDEN);
  await assert.rejects(s.access.setForumAccess(member, forumId, { access: 'private', visibility: 'secret' }), FORBIDDEN);
  // Sí puede participar.
  const { topic } = await s.controller.createTopic(member, forumId, { title: 'Hola', body: 'B' });
  await s.controller.createPost(member, topic.id, { body: 'R' });
});

test('grupos: un administrador gestiona grupos y miembros; los errores son 404 o 409 según el caso', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const admin = s.as('admin');
  const { group } = (await s.access.createGroup(admin, { name: 'Moderadores' })) as { group: { id: string } };
  await assert.rejects(s.access.createGroup(admin, { name: 'moderadores' }), (e) => e instanceof ConflictException);
  await s.access.addMember(admin, group.id, s.memberId, {});
  const { members } = (await s.access.listMembers(admin, group.id)) as { members: { userId: string }[] };
  assert.deepEqual(members.map((m) => m.userId), [s.memberId]);
  // Una persona que no es de la comunidad, o un grupo inexistente, dan 404.
  await assert.rejects(s.access.addMember(admin, group.id, randomUUID(), {}), NOT_FOUND);
  await assert.rejects(s.access.addMember(admin, randomUUID(), s.memberId, {}), NOT_FOUND);
  await assert.rejects(s.access.removeMember(admin, group.id, s.otherId), NOT_FOUND);
  await s.access.removeMember(admin, group.id, s.memberId);
  await s.access.deleteGroup(admin, group.id);
  await assert.rejects(s.access.deleteGroup(admin, group.id), NOT_FOUND);
});

test('delegar: una regla de comunidad da a un grupo permisos de gestión y de moderación', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const { group } = (await s.access.createGroup(admin, { name: 'Staff' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});

  await assert.rejects(s.controller.updateForum(member, forumId, { isLocked: true }), FORBIDDEN);
  await s.access.setRule(admin, { groupId: group.id, permission: 'forum.lock', allowed: true });
  await s.controller.updateForum(member, forumId, { isLocked: true });
  // Bloquear no incluye renombrar: eso sigue siendo de administradores.
  await assert.rejects(s.controller.updateForum(member, forumId, { name: 'X' }), FORBIDDEN);
  await assert.rejects(s.controller.createTopic(s.as('other'), forumId, { title: 'x', body: 'x' }), FORBIDDEN);

  await assert.rejects(s.access.listCommunityMembers(member), FORBIDDEN);
  await s.access.setRule(admin, { groupId: group.id, permission: 'groups.manage', allowed: true });
  await s.access.createGroup(member, { name: 'Otro grupo' });
  // Con uno de los dos permisos de gestión ya se puede elegir a los miembros, sin ver emails.
  const { members } = await s.access.listCommunityMembers(member);
  assert.equal(members.length, 3);
  assert.ok(members.every((m) => !('email' in m)));
  // Gestionar grupos no da acceso a las reglas.
  await assert.rejects(s.access.listRules(member), FORBIDDEN);
});

test('fijar y cerrar temas: administradores y moderadores (forum.lock); cerrar congela al autor', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const { topic } = await s.controller.createTopic(other, forumId, { title: 'Viejo', body: 'Primero' });
  const { topic: second } = await s.controller.createTopic(other, forumId, { title: 'Nuevo', body: 'Segundo' });
  const { post } = await s.controller.createPost(other, topic.id, { body: 'Mi respuesta' });

  // Un miembro normal no puede, y la web lo sabe por canLock.
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.canLock, false);
  await assert.rejects(s.controller.updateTopic(member, topic.id, { isPinned: true }), FORBIDDEN);
  await assert.rejects(s.controller.updateTopic(other, topic.id, { isLocked: true }), FORBIDDEN);
  // Un tema inexistente da 404.
  await assert.rejects(s.controller.updateTopic(admin, randomUUID(), { isPinned: true }), NOT_FOUND);

  // El administrador fija: el tema fijado sale primero aunque sea más antiguo.
  const pinned = await s.controller.updateTopic(admin, topic.id, { isPinned: true });
  assert.equal(pinned.topic.isPinned, true);
  assert.equal(pinned.topic.isLocked, false);
  assert.equal(pinned.topic.canLock, true);
  const order = (await s.controller.listTopics(member, forumId, {})).topics.map((x) => x.id);
  assert.deepEqual(order, [topic.id, second.id]);

  // Un moderador (grupo con forum.lock) cierra: nadie responde y el autor ya no edita ni borra.
  const { group } = (await s.access.createGroup(admin, { name: 'Moderadores' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});
  await s.access.setRule(admin, { groupId: group.id, permission: 'forum.lock', allowed: true });
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.canLock, true);
  const locked = await s.controller.updateTopic(member, topic.id, { isLocked: true });
  assert.equal(locked.topic.isLocked, true);
  assert.equal(locked.topic.isPinned, true, 'cerrar no cambia el fijado');
  await assert.rejects(s.controller.createPost(other, topic.id, { body: 'x' }), FORBIDDEN);
  await assert.rejects(s.controller.editPost(other, post.id, { body: 'x' }), FORBIDDEN);
  await assert.rejects(s.controller.deletePost(other, post.id), FORBIDDEN);
  const { posts } = await s.controller.listPosts(other, topic.id, {});
  assert.ok(posts.every((p) => !p.canEdit && !p.canDelete));

  // Al reabrir, todo vuelve.
  await s.controller.updateTopic(member, topic.id, { isLocked: false });
  await s.controller.editPost(other, post.id, { body: 'Editado' });
  await s.controller.createPost(other, topic.id, { body: 'Otra' });

  // El moderador también desfija; una regla que niega forum.lock en el foro se lo quita ahí.
  assert.equal((await s.controller.updateTopic(member, topic.id, { isPinned: false })).topic.isPinned, false);
  await s.access.setRule(admin, { groupId: group.id, forumId, permission: 'forum.lock', allowed: false });
  await assert.rejects(s.controller.updateTopic(member, topic.id, { isPinned: true }), FORBIDDEN);
});

test('título del tema: su autor mientras esté abierto; moderadores y administradores siempre', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const { topic } = await s.controller.createTopic(other, forumId, { title: 'Titulo con erata', body: 'Texto' });

  // El autor lo cambia (se recortan los espacios) y la web lo sabe por canEditTitle.
  assert.equal((await s.controller.getTopic(other, topic.id)).topic.canEditTitle, true);
  assert.equal((await s.controller.updateTopic(other, topic.id, { title: '  Título corregido ' })).topic.title, 'Título corregido');
  // Otro miembro no, ni puede colar un cierre junto al título.
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.canEditTitle, false);
  await assert.rejects(s.controller.updateTopic(member, topic.id, { title: 'Mío' }), FORBIDDEN);
  await assert.rejects(s.controller.updateTopic(other, topic.id, { title: 'Otro', isLocked: true }), FORBIDDEN);
  assert.equal((await s.controller.getTopic(admin, topic.id)).topic.isLocked, false);

  // Cerrado: el autor ya no; el administrador sí.
  await s.controller.updateTopic(admin, topic.id, { isLocked: true });
  assert.equal((await s.controller.getTopic(other, topic.id)).topic.canEditTitle, false);
  await assert.rejects(s.controller.updateTopic(other, topic.id, { title: 'Tarde' }), FORBIDDEN);
  assert.equal((await s.controller.updateTopic(admin, topic.id, { title: 'Del admin' })).topic.title, 'Del admin');

  // Un moderador (forum.lock) también, aunque esté cerrado.
  const { group } = (await s.access.createGroup(admin, { name: 'Moderadores' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});
  await s.access.setRule(admin, { groupId: group.id, permission: 'forum.lock', allowed: true });
  assert.equal((await s.controller.updateTopic(member, topic.id, { title: 'Del moderador' })).topic.title, 'Del moderador');

  // Con el tema abierto pero el foro bloqueado, el autor tampoco.
  await s.controller.updateTopic(admin, topic.id, { isLocked: false });
  await s.controller.updateForum(admin, forumId, { isLocked: true });
  await assert.rejects(s.controller.updateTopic(other, topic.id, { title: 'Foro cerrado' }), FORBIDDEN);
});

test('HTML en mensajes: se limpia al guardar; los scripts solo con post.scripts y quedan marcados', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const widget = '<script src="https://cdn.ejemplo.es/w.js"></script>';

  // Un miembro: el HTML se limpia y el script desaparece.
  const { topic, post } = await s.controller.createTopic(member, forumId, {
    title: 'HTML',
    body: `<p onclick="robar()" style="display:flex">hola</p>${widget}`,
  });
  assert.equal(post.body, '<p style="display:flex">hola</p>');
  assert.equal(post.hasScripts, false);
  // Si solo traía cosas prohibidas, queda vacío: 400.
  await assert.rejects(s.controller.createPost(member, topic.id, { body: `${widget}<p> </p>` }), BAD_REQUEST);

  // El administrador sí conserva el script (enlace https, sin código dentro).
  const withScript = (await s.controller.createPost(admin, topic.id, { body: `<p>widget</p>${widget}` })).post;
  assert.equal(withScript.hasScripts, true);
  assert.match(withScript.body, /<script src="https:\/\/cdn\.ejemplo\.es\/w\.js" async><\/script>/);

  // Con la clave post.scripts, un grupo de confianza también.
  const { group } = (await s.access.createGroup(admin, { name: 'Confianza' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});
  await s.access.setRule(admin, { groupId: group.id, permission: 'post.scripts', allowed: true });
  const edited = await s.controller.editPost(member, post.id, { body: `<p>ahora sí</p>${widget}` });
  assert.equal(edited.post.hasScripts, true);
  // Al quitarse la clave y editar de nuevo, el script se va.
  await s.access.setRule(admin, { groupId: group.id, permission: 'post.scripts', allowed: false });
  const again = await s.controller.editPost(member, post.id, { body: `<p>otra vez</p>${widget}` });
  assert.equal(again.post.hasScripts, false);
  assert.equal(again.post.body, '<p>otra vez</p>');
});

test('leídos: los temas con mensajes nuevos salen sin leer hasta verlos; «todo leído» los limpia', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const { topic, post: first } = await s.controller.createTopic(admin, forumId, { title: 'Novedades', body: 'uno' });
  const unreadOf = async () =>
    Object.fromEntries((await s.controller.listTopics(member, forumId, {})).topics.map((x) => [x.id, x.unread]));

  // Quien lo escribe lo tiene leído; el resto no.
  assert.equal((await s.controller.listTopics(admin, forumId, {})).topics[0]?.unread, false);
  assert.deepEqual(await unreadOf(), { [topic.id]: true });
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.firstUnreadPostId, first.id);

  // Al ver el mensaje queda leído; una respuesta nueva lo vuelve a marcar, y apunta a ella.
  await s.controller.markRead(member, topic.id, { postId: first.id });
  assert.deepEqual(await unreadOf(), { [topic.id]: false });
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.firstUnreadPostId, null);
  const { post: second } = await s.controller.createPost(admin, topic.id, { body: 'dos' });
  await s.controller.createPost(admin, topic.id, { body: 'tres' });
  assert.deepEqual(await unreadOf(), { [topic.id]: true });
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.firstUnreadPostId, second.id);
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.postCount, 3);

  // Marcar un mensaje anterior no hace retroceder.
  await s.controller.markRead(member, topic.id, { postId: second.id });
  await s.controller.markRead(member, topic.id, { postId: first.id });
  assert.notEqual((await s.controller.getTopic(member, topic.id)).topic.firstUnreadPostId, second.id);

  // «Marcar todo como leído».
  await s.controller.markAllRead(member);
  assert.deepEqual(await unreadOf(), { [topic.id]: false });
  // Un mensaje de otro tema no sirve para marcar este.
  const { topic: other, post: otherPost } = await s.controller.createTopic(admin, forumId, { title: 'Otro', body: 'x' });
  await s.controller.markRead(member, topic.id, { postId: otherPost.id });
  assert.equal((await s.controller.getTopic(member, other.id)).topic.firstUnreadPostId, otherPost.id);
});

test('posición de un mensaje: su tema y cuántos tiene delante; un secreto da 404', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const { topic } = await s.controller.createTopic(admin, forumId, { title: 'Largo', body: '0' });
  let last = '';
  for (let i = 1; i <= 4; i++) last = (await s.controller.createPost(admin, topic.id, { body: String(i) })).post.id;
  assert.deepEqual(await s.controller.postPosition(s.as('member'), last), { topicId: topic.id, index: 4 });
  await assert.rejects(s.controller.postPosition(admin, randomUUID()), NOT_FOUND);
  await s.access.setTopicAccess(admin, topic.id, { access: 'private', visibility: 'secret' });
  await assert.rejects(s.controller.postPosition(s.as('member'), last), NOT_FOUND);
});

test('historial de ediciones: guarda la versión anterior; lo ven el autor y los moderadores', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const { topic } = await s.controller.createTopic(admin, forumId, { title: 'T', body: 'abre' });
  const { post } = await s.controller.createPost(member, topic.id, { body: '<p>primera</p>' });
  await s.controller.editPost(member, post.id, { body: '<p>segunda</p>' });
  // Guardar sin cambios no crea versión.
  await s.controller.editPost(member, post.id, { body: '<p>segunda</p>' });
  await s.controller.editPost(admin, post.id, { body: '<p>tercera</p>' });

  const { revisions } = await s.controller.postRevisions(member, post.id);
  assert.deepEqual(revisions.map((r) => r.body), ['<p>segunda</p>', '<p>primera</p>']);
  assert.deepEqual(revisions.map((r) => r.editedByName?.split(' ')[0]), ['admin', 'miembro']);
  assert.equal((await s.controller.postRevisions(admin, post.id)).revisions.length, 2);
  await assert.rejects(s.controller.postRevisions(other, post.id), FORBIDDEN);

  // Al borrar el mensaje se borra también su historial.
  await s.controller.deletePost(member, post.id);
  assert.deepEqual((await s.controller.postRevisions(admin, post.id)).revisions, []);
});

test('avisos: respuestas a temas seguidos, menciones y citas; nunca a uno mismo ni a quien no puede leer', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const names = Object.fromEntries(
    (
      await temp!.pool.query<{ id: string; displayName: string }>(
        `SELECT id, display_name AS "displayName" FROM users WHERE id = ANY($1::uuid[])`,
        [[s.memberId, s.otherId]],
      )
    ).rows.map((row) => [row.id, row.displayName]),
  );
  const kindsOf = async (who: AuthRequest) => (await s.controller.listNotifications(who, {})).notifications.map((n) => n.kind);

  // El miembro abre un tema: lo sigue. El admin responde: aviso de respuesta al miembro, no a sí mismo.
  const { topic, post: first } = await s.controller.createTopic(member, forumId, { title: 'Avisos', body: 'abro' });
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.subscribed, true);
  await s.controller.createPost(admin, topic.id, { body: '<p>hola</p>' });
  assert.deepEqual(await kindsOf(member), ['reply']);
  assert.deepEqual(await kindsOf(admin), []);
  assert.equal((await s.controller.unreadNotifications(member)).unread, 1);

  // Mención por nombre público (sin distinguir mayúsculas) y cita: el más importante gana.
  const mention = `<p>Oye @${names[s.otherId]!.toUpperCase()}, mira esto</p>`;
  await s.controller.createPost(admin, topic.id, { body: mention });
  assert.deepEqual(await kindsOf(other), ['mention']);
  const quote = `<blockquote class="cita"><p class="cita-autor"><a href="/topics/${topic.id}#post-${first.id}">x</a> escribió:</p><p>abro @${names[s.otherId]}</p></blockquote><p>de acuerdo</p>`;
  await s.controller.createPost(admin, topic.id, { body: quote });
  const memberKinds = await kindsOf(member);
  assert.equal(memberKinds[0], 'quote', 'la cita al miembro cuenta como cita');
  // La mención que estaba dentro de lo citado no vuelve a avisar.
  assert.equal((await kindsOf(other)).length, 1);

  // Leídos.
  const { notifications } = await s.controller.listNotifications(member, {});
  await s.controller.markNotificationRead(member, notifications[0]!.id);
  await assert.rejects(s.controller.markNotificationRead(other, notifications[1]!.id), NOT_FOUND);
  await s.controller.markAllNotificationsRead(member);
  assert.equal((await s.controller.unreadNotifications(member)).unread, 0);

  // Dejar de seguir: sin más avisos de respuesta.
  await s.controller.setSubscription(member, topic.id, { subscribed: false });
  await s.controller.createPost(admin, topic.id, { body: 'otra' });
  assert.equal((await s.controller.unreadNotifications(member)).unread, 0);

  // Quien no puede leer el tema (secreto) no recibe avisos aunque lo mencionen.
  await s.controller.setSubscription(member, topic.id, { subscribed: true });
  await s.access.setTopicAccess(admin, topic.id, { access: 'private', visibility: 'secret' });
  await s.controller.createPost(admin, topic.id, { body: `<p>@${names[s.otherId]} secreto</p>` });
  assert.equal((await kindsOf(other)).length, 1);
  // El miembro es el autor del tema: lo sigue viendo y recibe el aviso.
  assert.equal((await s.controller.unreadNotifications(member)).unread, 1);
});

test('moderación: mover, dividir y unir temas (forum.delete o administrador)', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { categoryId, forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const { forum: second } = (await s.controller.createForum(admin, { categoryId, name: 'Otro foro' })) as { forum: { id: string } };
  const { topic } = await s.controller.createTopic(member, forumId, { title: 'Largo', body: '0' });
  const ids: string[] = [];
  for (let i = 1; i <= 4; i++) ids.push((await s.controller.createPost(member, topic.id, { body: String(i) })).post.id);

  // Un miembro normal no puede.
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.canModerate, false);
  await assert.rejects(s.controller.moveTopic(member, topic.id, { forumId: second.id }), FORBIDDEN);
  await assert.rejects(s.controller.splitTopic(member, topic.id, { postIds: [ids[2]!], title: 'x' }), FORBIDDEN);

  // Mover.
  assert.equal((await s.controller.getTopic(admin, topic.id)).topic.canModerate, true);
  assert.equal((await s.controller.moveTopic(admin, topic.id, { forumId: second.id })).topic.forumId, second.id);
  await assert.rejects(s.controller.moveTopic(admin, topic.id, { forumId: randomUUID() }), NOT_FOUND);

  // Dividir: los mensajes 3 y 4 a un tema nuevo; el primero no se puede llevar.
  const { posts: all } = await s.controller.listPosts(admin, topic.id, {});
  await assert.rejects(s.controller.splitTopic(admin, topic.id, { postIds: [all[0]!.id], title: 'x' }), BAD_REQUEST);
  const { topic: split } = await s.controller.splitTopic(admin, topic.id, { postIds: [ids[3]!, ids[2]!], title: 'Aparte' });
  assert.equal(split.title, 'Aparte');
  assert.equal(split.replyCount, 1);
  assert.equal((await s.controller.getTopic(admin, topic.id)).topic.replyCount, 2);
  assert.deepEqual((await s.controller.listPosts(admin, split.id, {})).posts.map((p) => p.body), ['3', '4']);

  // Unir: vuelven al original, intercalados por fecha, y el otro desaparece.
  const { topic: merged } = await s.controller.mergeTopic(admin, split.id, { targetTopicId: topic.id });
  assert.equal(merged.replyCount, 4);
  assert.deepEqual((await s.controller.listPosts(admin, topic.id, {})).posts.map((p) => p.body), ['0', '1', '2', '3', '4']);
  await assert.rejects(s.controller.getTopic(admin, split.id), NOT_FOUND);
  await assert.rejects(s.controller.mergeTopic(admin, topic.id, { targetTopicId: topic.id }), BAD_REQUEST);

  // Con forum.delete un grupo de moderadores también puede.
  const { group } = (await s.access.createGroup(admin, { name: 'Mods' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});
  await s.access.setRule(admin, { groupId: group.id, permission: 'forum.delete', allowed: true });
  assert.equal((await s.controller.moveTopic(member, topic.id, { forumId })).topic.forumId, forumId);
});

test('prefijos: los gestiona el administrador; un tema lleva uno y se filtra por él', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  await assert.rejects(s.controller.createPrefix(member, { name: 'Abierta' }), FORBIDDEN);
  const { prefix: open } = await s.controller.createPrefix(admin, { name: 'Abierta', color: '#2f9e44' });
  const { prefix: plot } = await s.controller.createPrefix(admin, { name: 'Trama', position: 1 });
  await assert.rejects(s.controller.createPrefix(admin, { name: 'abierta' }), (e) => e instanceof ConflictException);
  assert.deepEqual((await s.controller.listPrefixes(member)).prefixes.map((p) => p.name), ['Abierta', 'Trama']);

  const { topic } = await s.controller.createTopic(member, forumId, { title: 'Con prefijo', body: 'x', prefixId: open.id });
  assert.deepEqual([topic.prefixName, topic.prefixColor], ['Abierta', '#2f9e44']);
  await s.controller.createTopic(member, forumId, { title: 'Sin prefijo', body: 'x' });
  await assert.rejects(s.controller.createTopic(member, forumId, { title: 'x', body: 'x', prefixId: randomUUID() }), BAD_REQUEST);

  const filtered = await s.controller.listTopics(member, forumId, { prefijo: open.id });
  assert.deepEqual(filtered.topics.map((x) => x.title), ['Con prefijo']);
  assert.equal((await s.controller.listTopics(member, forumId, {})).topics.length, 2);

  // El autor lo cambia (o lo quita) como el título; otro miembro no.
  assert.equal((await s.controller.updateTopic(member, topic.id, { prefixId: plot.id })).topic.prefixName, 'Trama');
  await assert.rejects(s.controller.updateTopic(s.as('other'), topic.id, { prefixId: open.id }), FORBIDDEN);
  assert.equal((await s.controller.updateTopic(member, topic.id, { prefixId: null })).topic.prefixId, null);

  // Borrar el prefijo deja los temas sin prefijo.
  await s.controller.updateTopic(member, topic.id, { prefixId: plot.id });
  await s.controller.deletePrefix(admin, plot.id);
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.prefixId, null);
});

test('encuestas: se crean con el tema; un voto por persona; resultados tras votar o al cerrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const { topic } = await s.controller.createTopic(admin, forumId, {
    title: 'Votación',
    body: '¿Qué hacemos?',
    poll: { question: '¿Dónde quedamos?', options: ['Taberna', 'Bosque', 'Castillo'], multiple: false },
  });
  const { poll } = await s.controller.getPoll(member, topic.id);
  assert.ok(poll);
  assert.equal(poll.canVote, true);
  assert.deepEqual(poll.options.map((o) => [o.label, o.votes]), [['Taberna', null], ['Bosque', null], ['Castillo', null]]);

  const [taberna, bosque] = poll.options;
  await assert.rejects(s.controller.vote(member, topic.id, { optionIds: [taberna!.id, bosque!.id] }), BAD_REQUEST);
  await assert.rejects(s.controller.vote(member, topic.id, { optionIds: [randomUUID()] }), BAD_REQUEST);
  const voted = (await s.controller.vote(member, topic.id, { optionIds: [taberna!.id] })).poll;
  assert.deepEqual(voted.options.map((o) => o.votes), [1, 0, 0]);
  assert.equal(voted.canVote, false);
  await assert.rejects(s.controller.vote(member, topic.id, { optionIds: [bosque!.id] }), (e) => e instanceof ConflictException);
  // Quien no ha votado sigue sin ver los resultados.
  assert.equal((await s.controller.getPoll(other, topic.id)).poll?.options[0]?.votes, null);

  // Cerrada: resultados para todos y no se vota. Tema cerrado: tampoco.
  await temp!.pool.query(`UPDATE polls SET closes_at = now() - interval '1 minute' WHERE topic_id = $1`, [topic.id]);
  const closed = (await s.controller.getPoll(other, topic.id)).poll!;
  assert.equal(closed.closed, true);
  assert.equal(closed.options[0]?.votes, 1);
  await assert.rejects(s.controller.vote(other, topic.id, { optionIds: [bosque!.id] }), FORBIDDEN);

  // Respuesta múltiple.
  const { topic: multi } = await s.controller.createTopic(admin, forumId, {
    title: 'Varias',
    body: 'x',
    poll: { question: 'Elige', options: ['A', 'B'], multiple: true },
  });
  const options = (await s.controller.getPoll(member, multi.id)).poll!.options;
  const both = (await s.controller.vote(member, multi.id, { optionIds: options.map((o) => o.id) })).poll;
  assert.equal(both.voters, 1);
  assert.deepEqual(both.options.map((o) => o.votes), [1, 1]);
  await s.controller.updateTopic(admin, multi.id, { isLocked: true });
  await assert.rejects(s.controller.vote(other, multi.id, { optionIds: [options[0]!.id] }), FORBIDDEN);

  // Un tema sin encuesta.
  const { topic: plain } = await s.controller.createTopic(admin, forumId, { title: 'Normal', body: 'x' });
  assert.equal((await s.controller.getPoll(member, plain.id)).poll, null);
});

test('personajes: cada uno escribe con los suyos; el mensaje muestra el personaje y su firma', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');

  const { character: elara } = await s.controller.createCharacter(member, {
    name: 'Elara',
    avatarUrl: 'https://i.imgur.com/elara.png',
    signature: '— Elara, de los bosques',
    bio: 'Exploradora.',
  });
  await assert.rejects(s.controller.createCharacter(other, { name: 'elara' }), (e) => e instanceof ConflictException);
  await assert.rejects(s.controller.createCharacter(member, { name: 'X', avatarUrl: 'http://no.es/a.png' }), BAD_REQUEST);
  assert.deepEqual((await s.controller.listCharacters(member)).characters.map((c) => c.name), ['Elara']);
  assert.deepEqual((await s.controller.listCharacters(other, s.memberId)).characters.map((c) => c.name), ['Elara']);

  // Direcciones cortas: el personaje por su número (/pj12) y los números de miembros y personajes.
  assert.ok(Number.isInteger(elara.characterNumber) && elara.characterNumber > 0);
  assert.equal((await s.controller.getCharacter(other, String(elara.characterNumber))).character.id, elara.id);
  await assert.rejects(s.controller.getCharacter(other, '999999'), NOT_FOUND);
  const short = await s.controller.shortIds(other, { usuarios: `${s.memberId},${s.memberId}`, personajes: elara.id });
  assert.ok(short.users[s.memberId]! > 0);
  assert.equal(short.characters[elara.id], elara.characterNumber);

  // Escribir como personaje: se ve el personaje, su avatar y su firma; la cuenta sigue siendo el autor.
  const { topic, post } = await s.controller.createTopic(member, forumId, { title: 'Rol', body: 'Entra en la taberna', characterId: elara.id });
  assert.equal(post.characterName, 'Elara');
  assert.equal(post.characterAvatarUrl, 'https://i.imgur.com/elara.png');
  assert.equal(post.signature, '— Elara, de los bosques');
  assert.equal(post.authorId, s.memberId);
  // En el listado del foro: el tema muestra el personaje con que se abrió y quién escribió el último.
  const listed = (await s.controller.listTopics(other, forumId, {})).topics.find((x) => x.id === topic.id)!;
  assert.equal(listed.characterName, 'Elara');
  assert.equal(listed.lastPost?.characterName, 'Elara');
  await s.controller.createPost(other, topic.id, { body: 'Bienvenida' });
  const after = (await s.controller.listTopics(member, forumId, {})).topics.find((x) => x.id === topic.id)!;
  assert.equal(after.characterName, 'Elara', 'sigue siendo el del primer mensaje');
  assert.equal(after.lastPost?.authorId, s.otherId);
  assert.equal(after.lastPost?.characterName, null);

  // Nadie escribe con un personaje ajeno, ni siquiera el administrador.
  await assert.rejects(s.controller.createPost(admin, topic.id, { body: 'x', characterId: elara.id }), BAD_REQUEST);
  await assert.rejects(s.controller.createPost(other, topic.id, { body: 'x', characterId: randomUUID() }), BAD_REQUEST);

  // Al editar, el autor puede cambiar a su cuenta; el administrador no puede tocar el personaje.
  const asSelf = (await s.controller.editPost(member, post.id, { body: 'Entra', characterId: null })).post;
  assert.equal(asSelf.characterId, null);
  await assert.rejects(s.controller.editPost(admin, post.id, { body: 'x', characterId: elara.id }), FORBIDDEN);
  await s.controller.editPost(member, post.id, { body: 'Entra', characterId: elara.id });
  // Editar sin characterId lo deja como estaba.
  assert.equal((await s.controller.editPost(admin, post.id, { body: 'Entra (corregido)' })).post.characterName, 'Elara');

  // Para autocompletar: cuentas y personajes, con la cuenta que lleva cada personaje.
  const { names } = await s.controller.mentionNames(other);
  const memberName = names.find((n) => n.kind === 'account' && n.name.startsWith('miembro '))?.name;
  assert.ok(memberName);
  assert.deepEqual(names.find((n) => n.kind === 'character'), { name: 'Elara', kind: 'character', owner: memberName });

  // Mencionar al personaje avisa a quien lo lleva.
  await s.controller.createPost(other, topic.id, { body: '<p>Saludos, @Elara</p>' });
  assert.equal((await s.controller.listNotifications(member, {})).notifications[0]?.kind, 'mention');

  // Solo su dueño (o un administrador) lo cambia o lo borra; borrado, el mensaje vuelve a la cuenta.
  await assert.rejects(s.controller.updateCharacter(other, elara.id, { name: 'Otra' }), FORBIDDEN);
  assert.equal((await s.controller.updateCharacter(member, elara.id, { bio: 'Arquera.' })).character.bio, 'Arquera.');
  await assert.rejects(s.controller.deleteCharacter(other, elara.id), FORBIDDEN);
  await s.controller.deleteCharacter(member, elara.id);
  const { posts } = await s.controller.listPosts(member, topic.id, {});
  assert.equal(posts[0]?.characterId, null);
  await assert.rejects(s.controller.getCharacter(member, elara.id), NOT_FOUND);
});

test('campos de perfil y miniperfil: los crea el admin; cuenta y personaje los rellenan; el mensaje trae cifras y campos', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');

  await assert.rejects(s.controller.createProfileField(member, { name: 'Raza', kind: 'short_text', appliesTo: 'character' }), FORBIDDEN);
  const { field: raza } = await s.controller.createProfileField(admin, { name: 'Raza', kind: 'select', appliesTo: 'character', options: ['Elfa', 'Enana'] });
  const { field: edad } = await s.controller.createProfileField(admin, { name: 'Edad', kind: 'number', appliesTo: 'character' });
  const { field: ficha } = await s.controller.createProfileField(admin, { name: 'Ficha', kind: 'icon_link', appliesTo: 'character', icon: 'scroll-text' });
  const { field: zona } = await s.controller.createProfileField(admin, { name: 'Zona horaria', kind: 'short_text', appliesTo: 'account' });
  const { field: historia } = await s.controller.createProfileField(admin, { name: 'Historia', kind: 'long_text', appliesTo: 'character' });
  await assert.rejects(s.controller.createProfileField(admin, { name: 'raza', kind: 'short_text', appliesTo: 'character' }), (e) => e instanceof ConflictException);
  await assert.rejects(s.controller.createProfileField(admin, { name: 'X', kind: 'icon_link', appliesTo: 'account', icon: 'bomba' }), BAD_REQUEST);
  assert.equal((await s.controller.listProfileFields(member)).fields.length, 5);

  // Cuenta: solo campos de cuenta.
  await s.controller.setMyFields(member, { values: { [zona.id]: '  Europa/Madrid ' } });
  await assert.rejects(s.controller.setMyFields(member, { values: { [raza.id]: 'Elfa' } }), BAD_REQUEST);
  assert.deepEqual((await s.controller.userFields(other, s.memberId)).values, [{ fieldId: zona.id, value: 'Europa/Madrid' }]);

  // Personaje: validación por tipo; solo su dueño.
  const { character } = await s.controller.createCharacter(member, { name: 'Brisa' });
  for (const bad of [{ [raza.id]: 'Orca' }, { [edad.id]: 'veinte' }, { [ficha.id]: 'http://x.es' }]) {
    await assert.rejects(s.controller.setCharacterFields(member, character.id, { values: bad }), BAD_REQUEST, JSON.stringify(bad));
  }
  await assert.rejects(s.controller.setCharacterFields(other, character.id, { values: { [raza.id]: 'Elfa' } }), FORBIDDEN);
  await s.controller.setCharacterFields(member, character.id, {
    values: { [raza.id]: 'Elfa', [edad.id]: '120', [ficha.id]: 'https://x.es/ficha', [historia.id]: 'Nació en [b]el bosque[/b].\nViaja.' },
  });
  // Vaciar un valor lo borra.
  await s.controller.setCharacterFields(member, character.id, { values: { [edad.id]: '' } });
  const brisa = (await s.controller.characterFields(other, character.id)).values;
  assert.deepEqual(brisa.map((v) => v.fieldId).sort(), [raza.id, ficha.id, historia.id].sort());

  // Miniperfil en los mensajes.
  const { topic } = await s.controller.createTopic(member, forumId, { title: 'Rol', body: 'uno', characterId: character.id });
  await s.controller.createPost(member, topic.id, { body: 'dos' });
  await s.controller.createPost(other, topic.id, { body: 'tres' });
  const { profiles } = await s.controller.listPosts(admin, topic.id, {});
  assert.deepEqual(
    { posts: profiles.users[s.memberId]!.posts, topics: profiles.users[s.memberId]!.topics },
    { posts: 2, topics: 1 },
  );
  assert.deepEqual(profiles.users[s.memberId]!.fields, [{ fieldId: zona.id, value: 'Europa/Madrid' }]);
  assert.equal(profiles.characters[character.id]!.posts, 1);
  assert.equal(profiles.characters[character.id]!.fields.length, 3);
  assert.equal(profiles.users[s.otherId]!.posts, 1);

  // Borrar un campo borra sus valores.
  await s.controller.deleteProfileField(admin, raza.id);
  assert.equal((await s.controller.characterFields(other, character.id)).values.length, 2);
});

test('secretos: un foro privado y secreto da 404 a quien no tiene acceso y se abre a un grupo', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { categoryId, forumId } = await structure(s);
  const admin = s.as('admin');
  const { topic } = await s.controller.createTopic(admin, forumId, { title: 'Reunión', body: 'Texto' });
  await s.access.setForumAccess(admin, forumId, { access: 'private', visibility: 'secret' });

  // No aparece en listados ni en contadores, y todas las rutas dan 404 (no 403).
  assert.deepEqual((await s.controller.listForums(s.as('member'))).forums, []);
  assert.equal((await s.controller.listForums(s.as('admin'))).forums[0]?.topicCount, 1);
  await assert.rejects(s.controller.listTopics(s.as('member'), forumId, {}), NOT_FOUND);
  await assert.rejects(s.controller.getTopic(s.as('member'), topic.id), NOT_FOUND);
  await assert.rejects(s.controller.listPosts(s.as('member'), topic.id, {}), NOT_FOUND);
  await assert.rejects(s.controller.createTopic(s.as('member'), forumId, { title: 'x', body: 'x' }), NOT_FOUND);
  await assert.rejects(s.controller.createPost(s.as('member'), topic.id, { body: 'x' }), NOT_FOUND);
  await assert.rejects(s.controller.updateForum(s.as('member'), forumId, { isLocked: true }), NOT_FOUND);

  // Un grupo con permiso de lectura lo abre; los demás siguen fuera.
  const { group } = (await s.access.createGroup(admin, { name: 'Confianza' })) as { group: { id: string } };
  await s.access.addMember(admin, group.id, s.memberId, {});
  await s.access.setRule(admin, { groupId: group.id, forumId, permission: 'forum.read', allowed: true });
  assert.equal((await s.controller.listForums(s.as('member'))).forums.length, 1);
  assert.equal((await s.controller.getTopic(s.as('member'), topic.id)).topic.title, 'Reunión');
  await s.controller.createPost(s.as('member'), topic.id, { body: 'dentro' });
  await assert.rejects(s.controller.getTopic(s.as('other'), topic.id), NOT_FOUND);

  // Negar a un usuario concreto gana al grupo.
  await s.access.setRule(admin, { userId: s.memberId, forumId, permission: 'forum.read', allowed: false });
  await assert.rejects(s.controller.getTopic(s.as('member'), topic.id), NOT_FOUND);
  assert.equal(categoryId.length > 0, true);
});

test('privado y visible: aparece en el listado pero responde 403 al entrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const { topic } = await s.controller.createTopic(admin, forumId, { title: 'Aviso', body: 'Texto' });
  await s.access.setForumAccess(admin, forumId, { access: 'private', visibility: 'visible' });

  const { forums } = (await s.controller.listForums(s.as('member'))) as { forums: { id: string; accessible: boolean }[] };
  assert.deepEqual(forums.map((f) => [f.id, f.accessible]), [[forumId, false]]);
  await assert.rejects(s.controller.listTopics(s.as('member'), forumId, {}), FORBIDDEN);
  // Los temas de dentro no se listan, así que nadie puede averiguar si existen: 404.
  await assert.rejects(s.controller.getTopic(s.as('member'), topic.id), NOT_FOUND);
  await assert.rejects(s.controller.createTopic(s.as('member'), forumId, { title: 'x', body: 'x' }), FORBIDDEN);
});

test('temas privados y secretos: el autor siempre ve el suyo y el contador no lo revela', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const mine = await s.controller.createTopic(s.as('member'), forumId, { title: 'Mío', body: 'B' });
  const open = await s.controller.createTopic(s.as('admin'), forumId, { title: 'Abierto', body: 'B' });
  await s.access.setTopicAccess(s.as('admin'), mine.topic.id, { access: 'private', visibility: 'secret' });

  assert.deepEqual((await s.controller.listTopics(s.as('member'), forumId, {})).topics.map((x) => x.title).sort(), ['Abierto', 'Mío']);
  assert.deepEqual((await s.controller.listTopics(s.as('other'), forumId, {})).topics.map((x) => x.title), ['Abierto']);
  assert.equal((await s.controller.listForums(s.as('other'))).forums[0]?.topicCount, 1);
  assert.equal((await s.controller.listForums(s.as('member'))).forums[0]?.topicCount, 2);
  await assert.rejects(s.controller.getTopic(s.as('other'), mine.topic.id), NOT_FOUND);
  assert.equal((await s.controller.getTopic(s.as('other'), open.topic.id)).topic.title, 'Abierto');
});

test('categoría privada: sus foros públicos quedan fuera hasta que se concede acceso', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { categoryId, forumId } = await structure(s);
  const admin = s.as('admin');
  await s.access.setCategoryAccess(admin, categoryId, { access: 'private', visibility: 'secret' });
  assert.deepEqual((await s.controller.listCategories(s.as('member'))).categories, []);
  assert.deepEqual((await s.controller.listForums(s.as('member'))).forums, []);
  await assert.rejects(s.controller.listTopics(s.as('member'), forumId, {}), NOT_FOUND);
  await s.access.setRule(admin, { userId: s.memberId, categoryId, permission: 'forum.read', allowed: true });
  assert.equal((await s.controller.listCategories(s.as('member'))).categories.length, 1);
  assert.equal((await s.controller.listForums(s.as('member'))).forums.length, 1);
  await s.controller.listTopics(s.as('member'), forumId, {});
});

test('aislamiento: reglas, grupos y acceso de una comunidad no existen para la otra', async (t) => {
  if (skipIfNoDb(t)) return;
  const a = await site();
  const b = await site();
  const bs = await structure(b);
  const { group } = (await b.access.createGroup(b.as('admin'), { name: 'Solo B' })) as { group: { id: string } };
  await assert.rejects(a.access.setRule(a.as('admin'), { groupId: group.id, permission: 'forum.reply', allowed: true }), NOT_FOUND);
  await assert.rejects(a.access.setRule(a.as('admin'), { userId: a.memberId, forumId: bs.forumId, permission: 'forum.reply', allowed: true }), NOT_FOUND);
  await assert.rejects(a.access.setForumAccess(a.as('admin'), bs.forumId, { access: 'private', visibility: 'secret' }), NOT_FOUND);
  await assert.rejects(a.access.updateGroup(a.as('admin'), group.id, { name: 'hackeado' }), NOT_FOUND);
  await assert.rejects(a.access.listMembers(a.as('admin'), group.id), NOT_FOUND);
  assert.deepEqual((await a.access.listGroups(a.as('admin'))).groups, []);
  assert.deepEqual((await a.access.listRules(a.as('admin'))).rules, []);
  // El foro de B sigue intacto.
  assert.equal((await b.controller.listForums(b.as('member'))).forums[0]?.visibility, 'visible');
});

test('canCreateTopic y canReply: reflejan las reglas para que la web oculte los formularios', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const { topic } = await s.controller.createTopic(admin, forumId, { title: 'Ronda', body: 'Texto' });
  type Flags = { forums: { id: string; canCreateTopic: boolean }[] };
  const createFlag = async (role: 'admin' | 'member' | 'other') =>
    ((await s.controller.listForums(s.as(role))) as Flags).forums.find((f) => f.id === forumId)?.canCreateTopic;

  // Sin reglas, un miembro puede crear temas y responder.
  assert.equal(await createFlag('member'), true);
  assert.equal((await s.controller.getTopic(s.as('member'), topic.id)).topic.canReply, true);

  // Negar a una persona solo le afecta a ella; el administrador siempre puede.
  await s.access.setRule(admin, { userId: s.memberId, forumId, permission: 'forum.create_topic', allowed: false });
  await s.access.setRule(admin, { userId: s.memberId, forumId, permission: 'forum.reply', allowed: false });
  assert.equal(await createFlag('member'), false);
  assert.equal((await s.controller.getTopic(s.as('member'), topic.id)).topic.canReply, false);
  assert.equal(await createFlag('other'), true);
  assert.equal(await createFlag('admin'), true);
  assert.equal((await s.controller.getTopic(admin, topic.id)).topic.canReply, true);

  // En un foro privado y visible no se puede crear nada aunque aparezca listado.
  await s.access.setForumAccess(admin, forumId, { access: 'private', visibility: 'visible' });
  assert.equal(await createFlag('other'), false);
});

test('editar y borrar mensajes: autor, moderador y administrador; el primer mensaje borra el tema', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const admin = s.as('admin');
  const member = s.as('member');
  const other = s.as('other');
  const FORBIDDEN_ = (e: unknown) => e instanceof ForbiddenException;

  const { topic, post: first } = await s.controller.createTopic(member, forumId, { title: 'Hilo', body: 'Abro' });
  const { post: reply } = await s.controller.createPost(member, topic.id, { body: 'Respondo' });
  assert.deepEqual([reply.canEdit, reply.canDelete], [true, true]);

  // Cada uno ve lo que puede hacer con cada mensaje.
  type Flags = { posts: { id: string; canEdit: boolean; canDelete: boolean }[] };
  const flags = async (who: AuthRequest) =>
    ((await s.controller.listPosts(who, topic.id, {})) as Flags).posts.map((p) => [p.canEdit, p.canDelete]);
  // El autor no puede borrar el primero porque el tema ya tiene respuestas.
  assert.deepEqual(await flags(member), [[true, false], [true, true]]);
  assert.deepEqual(await flags(other), [[false, false], [false, false]]);
  assert.deepEqual(await flags(admin), [[true, true], [true, true]]);

  // Editar: el autor sí, otro miembro no.
  const edited = await s.controller.editPost(member, reply.id, { body: '  Respondo, corregido  ' });
  assert.equal(edited.post.body, 'Respondo, corregido');
  assert.ok(edited.post.editedAt);
  await assert.rejects(s.controller.editPost(other, reply.id, { body: 'x' }), FORBIDDEN_);
  await assert.rejects(s.controller.deletePost(other, reply.id), FORBIDDEN_);
  await assert.rejects(s.controller.deletePost(member, first.id), FORBIDDEN_);

  // Con el tema cerrado el autor ya no puede; el administrador sí edita.
  await temp!.pool.query(`UPDATE topics SET is_locked = true WHERE id = $1`, [topic.id]);
  await assert.rejects(s.controller.editPost(member, reply.id, { body: 'y' }), FORBIDDEN_);
  await assert.rejects(s.controller.deletePost(member, reply.id), FORBIDDEN_);
  assert.equal((await s.controller.editPost(admin, reply.id, { body: 'Moderado' })).post.body, 'Moderado');
  await temp!.pool.query(`UPDATE topics SET is_locked = false WHERE id = $1`, [topic.id]);

  // Quien tiene forum.delete borra mensajes ajenos: queda el hueco.
  await s.access.setRule(admin, { userId: s.otherId, forumId, permission: 'forum.delete', allowed: true });
  const removed = await s.controller.deletePost(other, reply.id);
  assert.equal(removed.deleted, 'post');
  const after = await s.controller.listPosts(member, topic.id, {});
  assert.deepEqual(after.posts.map((p) => [p.body, p.deletedAt !== null]), [['Abro', false], ['', true]]);
  assert.equal((await s.controller.getTopic(member, topic.id)).topic.replyCount, 1);
  await assert.rejects(s.controller.deletePost(admin, reply.id), (e) => e instanceof ConflictException);
  await assert.rejects(s.controller.editPost(member, reply.id, { body: 'z' }), (e) => e instanceof ConflictException);

  // El moderador borra el primer mensaje aunque haya respuestas: se va el tema entero.
  const gone = await s.controller.deletePost(other, first.id);
  assert.deepEqual(gone, { deleted: 'topic', forumId });
  await assert.rejects(s.controller.getTopic(member, topic.id), NOT_FOUND);

  // Un tema sin respuestas lo puede borrar su autor desde el primer mensaje.
  const solo = await s.controller.createTopic(member, forumId, { title: 'Solo', body: 'Nadie contesta' });
  assert.deepEqual(await s.controller.deletePost(member, solo.post.id), { deleted: 'topic', forumId });
  // Mensajes de temas que no se pueden ver: 404, igual que si no existieran.
  await assert.rejects(s.controller.deletePost(member, '00000000-0000-4000-8000-000000000000'), NOT_FOUND);
});

test('dados: se tiran en el servidor al publicar y quedan en el mensaje y en el registro', async (t) => {
  if (skipIfNoDb(t)) return;
  const s = await site();
  const { forumId } = await structure(s);
  const dice = new DiceService(temp!.pool);
  const member = { communityId: s.communityId, userId: s.memberId, isAdmin: false };
  const admin = { communityId: s.communityId, userId: s.adminId, isAdmin: true };

  const created = await s.service.createTopic(member, forumId, {
    title: 'Aventura',
    body: 'Ataco al goblin',
    rolls: [{ notation: '1d20+5', reason: 'Ataque' }, { notation: '2d6', reason: '' }],
  });
  assert.equal(created.post.rolls?.length, 2);
  const [attack] = created.post.rolls!;
  assert.equal(attack!.notation, '1d20+5');
  assert.equal(attack!.reason, 'Ataque');
  assert.ok(attack!.total! >= 6 && attack!.total! <= 25);

  // Al listar y al editar, el mensaje conserva sus tiradas (no se pueden cambiar).
  const posts = await s.service.listPosts(member, created.topic.id, {});
  assert.deepEqual(posts[0]!.rolls!.map((r) => r.total), created.post.rolls!.map((r) => r.total));
  const edited = await s.service.editPost(member, created.post.id, { body: 'Ataco al goblin (editado)' });
  assert.equal(edited.rolls?.length, 2);

  // Una tirada mal escrita: no se publica nada.
  await assert.rejects(s.service.createPost(member, created.topic.id, { body: 'x', rolls: [{ notation: '1d1', reason: '' }] }), BadRequestException);

  // Ajustes: solo quien gestiona; límites y dados propios.
  await assert.rejects(dice.save(member, { enabled: true, maxRollsPerPost: 1, maxDicePerRoll: 5, customDice: [] }), ForbiddenException);
  await dice.save(admin, {
    enabled: true,
    maxRollsPerPost: 1,
    maxDicePerRoll: 5,
    customDice: [{ nombre: 'destino', etiqueta: 'Destino', caras: ['Éxito', 'Fallo'] }],
  });
  await assert.rejects(
    s.service.createPost(member, created.topic.id, { body: 'x', rolls: [{ notation: '1d6', reason: '' }, { notation: '1d6', reason: '' }] }),
    BadRequestException,
  );
  await assert.rejects(s.service.createPost(member, created.topic.id, { body: 'x', rolls: [{ notation: '6d6', reason: '' }] }), BadRequestException);
  const reply = await s.service.createPost(member, created.topic.id, { body: 'Destino', rolls: [{ notation: '1d[destino]', reason: '' }] });
  assert.ok(['Éxito', 'Fallo'].includes(reply.rolls![0]!.result.terminos[0]!.valores[0]!.cara));
  assert.equal(reply.rolls![0]!.total, null);

  // Sin el permiso dice.roll en ese foro, o con los dados apagados, no se tira.
  await s.access.setRule(s.as('admin'), { userId: s.memberId, forumId, permission: 'dice.roll', allowed: false });
  await assert.rejects(s.service.createPost(member, created.topic.id, { body: 'x', rolls: [{ notation: '1d6', reason: '' }] }), ForbiddenException);
  await dice.save(admin, { enabled: false, maxRollsPerPost: 1, maxDicePerRoll: 5, customDice: [] });
  await assert.rejects(s.service.createPost(admin, created.topic.id, { body: 'x', rolls: [{ notation: '1d6', reason: '' }] }), ForbiddenException);

  // Registro: solo quien gestiona; las tiradas siguen ahí aunque se borre el tema.
  await assert.rejects(dice.log(member, { limit: 50, offset: 0 }), ForbiddenException);
  assert.equal((await dice.log(admin, { limit: 50, offset: 0 })).length, 3);
  await s.service.deletePost(admin, created.post.id);
  const log = await dice.log(admin, { limit: 50, offset: 0 });
  assert.equal(log.length, 3);
  assert.ok(log.every((roll) => roll.topicId === null));
  assert.equal((await dice.log(admin, { userId: s.adminId, limit: 50, offset: 0 })).length, 0);
});

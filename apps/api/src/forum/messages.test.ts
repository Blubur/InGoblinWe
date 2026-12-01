import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import {
  addMembership,
  countUnreadNotifications,
  createCommunity,
  createTempDatabase,
  listNotifications,
  type TempDatabase,
} from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import type { Tenant } from '../tenant/tenant';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { createConversationSchema } from './schemas';
import type { Viewer } from './viewer';

loadRootEnv();

// ---------- Esquemas y controlador (sin base de datos) ----------

test('privados, esquema: asunto obligatorio, de 1 a 19 personas más, ids uuid', () => {
  const ok = { subject: ' Hola ', participantIds: [randomUUID()], body: '<p>x</p>' };
  assert.equal(createConversationSchema.parse(ok).subject, 'Hola');
  assert.equal(createConversationSchema.safeParse({ ...ok, subject: '  ' }).success, false);
  assert.equal(createConversationSchema.safeParse({ ...ok, subject: 'x'.repeat(201) }).success, false);
  assert.equal(createConversationSchema.safeParse({ ...ok, participantIds: [] }).success, false);
  assert.equal(createConversationSchema.safeParse({ ...ok, participantIds: ['no'] }).success, false);
  assert.equal(createConversationSchema.safeParse({ ...ok, participantIds: Array.from({ length: 20 }, randomUUID) }).success, false);
  assert.equal(createConversationSchema.safeParse({ ...ok, body: ' ' }).success, false);
});

const COMMUNITY_ID = randomUUID();
const ID = randomUUID();
const community: Tenant = { kind: 'community', community: { id: COMMUNITY_ID, slug: 'foro', name: 'Foro', status: 'active' } };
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

test('privados, controlador: hace falta ser miembro con sesión, y la comunidad sale del host', async () => {
  const calls: unknown[][] = [];
  const service = new Proxy({}, { get: () => async (...args: unknown[]) => (calls.push(args), []) }) as unknown as MessagesService;
  const controller = new MessagesController(service);
  const ops: ((r: AuthRequest) => Promise<unknown>)[] = [
    (r) => controller.list(r, {}),
    (r) => controller.unread(r),
    (r) => controller.recipients(r),
    (r) => controller.create(r, { subject: 'S', participantIds: [ID], body: 'B', communityId: randomUUID() }),
    (r) => controller.get(r, ID),
    (r) => controller.listMessages(r, ID, {}),
    (r) => controller.reply(r, ID, { body: 'B' }),
    (r) => controller.addParticipants(r, ID, { userIds: [ID] }),
    (r) => controller.markRead(r, ID),
  ];
  for (const op of ops) {
    await assert.rejects(op(requestOf({ kind: 'platform' }, auth('owner'))), ForbiddenException);
    await assert.rejects(op(requestOf(community)), UnauthorizedException);
    await assert.rejects(op(requestOf(community, auth('user'))), ForbiddenException);
  }
  assert.equal(calls.length, 0);
  for (const op of ops) await op(requestOf(community, auth('member')));
  assert.equal(calls.length, ops.length);
  for (const args of calls) assert.deepEqual(args[0], { communityId: COMMUNITY_ID, userId: 'user-member', isAdmin: false });
  assert.deepEqual(Object.keys(calls[3]![1] as object).sort(), ['body', 'participantIds', 'subject']);
  await assert.rejects(controller.get(requestOf(community, auth('member')), 'no-uuid'), BadRequestException);
});

// ---------- Servicio contra PostgreSQL ----------

let temp: TempDatabase | undefined;
let skipReason: string | undefined;

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) skipReason = created.skipReason;
  else temp = created.db;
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

async function world() {
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `pm-${n}`, name: `PM ${n}`, host: `pm-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (label: string, isAdmin = false): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
      [`${label}${n}@example.com`, `${label}${n}`],
    );
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  return { service: new MessagesService(pool), viewer, communityId };
}

test('privados, servicio: conversación de grupo, avisos y lectura', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, viewer } = await world();
  const ana = await viewer('ana');
  const bea = await viewer('bea');
  const carla = await viewer('carla');
  const admin = await viewer('admin', true);

  const conversation = await service.create(ana, {
    subject: 'Plan',
    participantIds: [bea.userId, carla.userId],
    body: '<p>Hola <script>alert(1)</script><b>a todas</b></p>',
  });
  assert.equal(conversation.canAddParticipants, true);
  assert.equal(conversation.messageCount, 1);
  const [first] = await service.messages(bea, conversation.id, {});
  assert.ok(!first!.body.includes('script'), 'se limpia el HTML');
  assert.ok(first!.body.includes('<b>a todas</b>'));

  // Avisos: a bea y carla, no a ana.
  assert.equal(await countUnreadNotifications(temp!.pool, bea.communityId, bea.userId), 1);
  assert.equal(await countUnreadNotifications(temp!.pool, ana.communityId, ana.userId), 0);
  assert.equal(await service.unread(bea), 1);

  // Ni otros miembros ni los administradores ven la conversación.
  await assert.rejects(service.get(admin, conversation.id), NotFoundException);
  await assert.rejects(service.reply(admin, conversation.id, '<p>x</p>'), NotFoundException);
  assert.equal((await service.list(admin, {})).total, 0);

  // Responder avisa a los demás; leer quita el aviso.
  await service.markRead(bea, conversation.id);
  assert.equal(await service.unread(bea), 0);
  assert.equal(await countUnreadNotifications(temp!.pool, bea.communityId, bea.userId), 0);
  const reply = await service.reply(carla, conversation.id, '<p>Vale</p>');
  assert.equal(reply.authorId, carla.userId);
  const notices = await listNotifications(temp!.pool, ana.communityId, ana.userId);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]!.conversationId, conversation.id);
  assert.equal(await service.unread(bea), 1);
  await assert.rejects(service.reply(bea, conversation.id, '<p>   </p>'), BadRequestException);

  // Solo quien la empezó añade participantes.
  const dani = await viewer('dani');
  const names = (await service.recipients(ana)).map((m) => m.userId);
  assert.ok(names.includes(dani.userId) && names.includes(admin.userId) && !names.includes(ana.userId));
  await assert.rejects(service.addParticipants(bea, conversation.id, [dani.userId]), ForbiddenException);
  const grown = await service.addParticipants(ana, conversation.id, [dani.userId]);
  assert.equal(grown.participants.length, 4);
  assert.equal((await service.get(dani, conversation.id)).canAddParticipants, false);
  assert.equal((await service.list(dani, {})).conversations[0]!.subject, 'Plan');
});

test('privados, servicio: participantes de fuera de la comunidad y conversación consigo mismo', async (t) => {
  if (skipIfNoDb(t)) return;
  const one = await world();
  const two = await world();
  const ana = await one.viewer('ana');
  const outsider = await two.viewer('fuera');
  await assert.rejects(
    one.service.create(ana, { subject: 'x', participantIds: [outsider.userId], body: 'x' }),
    BadRequestException,
  );
  await assert.rejects(one.service.create(ana, { subject: 'x', participantIds: [ana.userId], body: 'x' }), BadRequestException);
});

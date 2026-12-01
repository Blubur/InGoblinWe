import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { createCommunity } from './communities';
import {
  addParticipants,
  addPrivateMessage,
  countConversations,
  countPrivateMessages,
  countUnreadConversations,
  createConversation,
  findConversation,
  listConversations,
  listPrivateMessages,
  markConversationRead,
  MAX_PARTICIPANTS,
  notifyPrivateMessage,
} from './conversations';
import { createCategory, createForum } from './forums';
import { addMembership } from './memberships';
import { countUnreadNotifications, createNotifications, listNotifications } from './notifications';
import { createTempDatabase, type TempDatabase } from './testing';
import { createTopic } from './topics';

loadRootEnv();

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

async function user(label: string): Promise<string> {
  const n = ++counter;
  const r = await temp!.pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
    [`${label}${n}@example.com`, `${label} ${n}`],
  );
  return r.rows[0]!.id;
}

async function community(): Promise<string> {
  const n = ++counter;
  const created = await createCommunity(temp!.pool, { slug: `privados-${n}`, name: `Privados ${n}`, host: `privados-${n}.test` });
  assert.ok(created.ok);
  return created.community.id;
}

async function members(communityId: string, ...labels: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const label of labels) {
    const id = await user(label);
    await addMembership(temp!.pool, communityId, id);
    ids.push(id);
  }
  return ids;
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 5));

test('privados: empezar, listar, leer y responder', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const c = await community();
  const [ana, bea, carla, dani] = await members(c, 'ana', 'bea', 'carla', 'dani');

  const created = await createConversation(pool, c, { createdBy: ana!, subject: 'Partida', participantIds: [bea!, carla!, bea!], body: '<p>Hola</p>' });
  assert.ok(created.ok);

  const forAna = await findConversation(pool, c, created.conversationId, ana!);
  assert.equal(forAna!.subject, 'Partida');
  assert.equal(forAna!.unread, false, 'quien la empieza la tiene leída');
  assert.deepEqual(forAna!.participants.map((p) => p.userId).sort(), [ana, bea, carla].sort());

  // Quien no participa no la ve.
  assert.equal(await findConversation(pool, c, created.conversationId, dani!), null);
  assert.deepEqual(await listConversations(pool, c, dani!), []);

  assert.equal((await findConversation(pool, c, created.conversationId, bea!))!.unread, true);
  assert.equal(await countUnreadConversations(pool, c, bea!), 1);
  await markConversationRead(pool, c, created.conversationId, bea!);
  assert.equal(await countUnreadConversations(pool, c, bea!), 0);

  await wait();
  const reply = await addPrivateMessage(pool, c, created.conversationId, bea!, '<p>Voy</p>');
  assert.equal(reply!.authorId, bea);
  assert.match(reply!.authorName!, /^bea /);
  assert.equal(await countUnreadConversations(pool, c, bea!), 0, 'quien escribe la tiene leída');
  assert.equal(await countUnreadConversations(pool, c, ana!), 1);

  // Quien no participa no puede escribir.
  assert.equal(await addPrivateMessage(pool, c, created.conversationId, dani!, '<p>Hola</p>'), null);

  const messages = await listPrivateMessages(pool, c, created.conversationId);
  assert.deepEqual(messages.map((m) => m.body), ['<p>Hola</p>', '<p>Voy</p>']);
  assert.equal(await countPrivateMessages(pool, c, created.conversationId), 2);
  assert.equal(await countConversations(pool, c, carla!), 1);

  // La más reciente primero.
  await wait();
  const second = await createConversation(pool, c, { createdBy: carla!, subject: 'Otra', participantIds: [ana!], body: '<p>x</p>' });
  assert.ok(second.ok);
  assert.deepEqual((await listConversations(pool, c, ana!)).map((x) => x.subject), ['Otra', 'Partida']);
});

test('privados: participantes deben ser miembros y hay un tope', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const c = await community();
  const other = await community();
  const [ana, bea] = await members(c, 'ana', 'bea');
  const [outsider] = await members(other, 'fuera');

  assert.deepEqual(await createConversation(pool, c, { createdBy: ana!, subject: 'x', participantIds: [ana!], body: 'x' }), {
    ok: false,
    reason: 'no_participants',
  });
  assert.deepEqual(await createConversation(pool, c, { createdBy: ana!, subject: 'x', participantIds: [outsider!], body: 'x' }), {
    ok: false,
    reason: 'not_member',
  });
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM conversations WHERE community_id = $1`, [c])).rows[0].n, 0);

  const many = await members(c, ...Array.from({ length: MAX_PARTICIPANTS }, (_, i) => `m${i}`));
  assert.deepEqual(await createConversation(pool, c, { createdBy: ana!, subject: 'x', participantIds: many, body: 'x' }), {
    ok: false,
    reason: 'too_many',
  });

  const created = await createConversation(pool, c, { createdBy: ana!, subject: 'x', participantIds: [bea!], body: 'x' });
  assert.ok(created.ok);
  assert.deepEqual(await addParticipants(pool, c, created.conversationId, [outsider!]), { ok: false, reason: 'not_member' });
  const added = await addParticipants(pool, c, created.conversationId, [bea!, ...many.slice(0, MAX_PARTICIPANTS - 2)]);
  assert.ok(added.ok);
  assert.equal(added.added.length, MAX_PARTICIPANTS - 2, 'bea ya estaba');
  assert.deepEqual(await addParticipants(pool, c, created.conversationId, [many.at(-1)!]), { ok: false, reason: 'too_many' });
});

test('privados: un aviso sin leer por conversación, junto a los del foro', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const c = await community();
  const [ana, bea] = await members(c, 'ana', 'bea');
  const created = await createConversation(pool, c, { createdBy: ana!, subject: 'Aviso', participantIds: [bea!], body: 'uno' });
  assert.ok(created.ok);

  await notifyPrivateMessage(pool, c, created.conversationId, created.messageId, ana!, [ana!, bea!]);
  assert.equal(await countUnreadNotifications(pool, c, ana!), 0, 'nunca a quien escribe');
  const second = await addPrivateMessage(pool, c, created.conversationId, ana!, 'dos');
  await notifyPrivateMessage(pool, c, created.conversationId, second!.id, ana!, [bea!]);
  assert.equal(await countUnreadNotifications(pool, c, bea!), 1);
  const [notice] = await listNotifications(pool, c, bea!);
  assert.equal(notice!.kind, 'private_message');
  assert.equal(notice!.conversationSubject, 'Aviso');
  assert.equal(notice!.messageId, second!.id);
  assert.equal(notice!.topicId, null);

  // Avisos del foro siguen listándose.
  const category = await createCategory(pool, c, { name: 'Cat' });
  const forum = await createForum(pool, c, { categoryId: category.id, name: 'General' });
  assert.ok(forum.ok);
  const topic = await createTopic(pool, c, { forumId: forum.forum.id, authorId: ana!, title: 'Tema', body: 'x' });
  assert.ok(topic.ok);
  await createNotifications(pool, c, [{ userId: bea!, kind: 'reply', topicId: topic.topic.id, postId: topic.post.id, actorId: ana! }]);
  const both = await listNotifications(pool, c, bea!);
  assert.deepEqual(both.map((n) => n.kind).sort(), ['private_message', 'reply']);
  assert.equal(both.find((n) => n.kind === 'reply')!.topicTitle, 'Tema');

  // Leer la conversación lee su aviso; el siguiente mensaje crea uno nuevo.
  await markConversationRead(pool, c, created.conversationId, bea!);
  assert.equal(await countUnreadNotifications(pool, c, bea!), 1);
  const third = await addPrivateMessage(pool, c, created.conversationId, ana!, 'tres');
  await notifyPrivateMessage(pool, c, created.conversationId, third!.id, ana!, [bea!]);
  assert.equal(await countUnreadNotifications(pool, c, bea!), 2);
  assert.equal((await listNotifications(pool, c, bea!)).filter((n) => n.kind === 'private_message').length, 2);
});

test('privados: aislados por comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const c = await community();
  const other = await community();
  const [ana, bea] = await members(c, 'ana', 'bea');
  await addMembership(pool, other, ana!);
  const created = await createConversation(pool, c, { createdBy: ana!, subject: 'Solo aquí', participantIds: [bea!], body: 'x' });
  assert.ok(created.ok);
  assert.equal(await findConversation(pool, other, created.conversationId, ana!), null);
  assert.deepEqual(await listConversations(pool, other, ana!), []);
  assert.equal(await addPrivateMessage(pool, other, created.conversationId, ana!, 'x'), null);
});

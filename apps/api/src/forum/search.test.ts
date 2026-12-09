import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import {
  addMembership,
  createCategory,
  createCommunity,
  createForum,
  createTempDatabase,
  createTopic,
  setAccess,
  type TempDatabase,
} from '@goblins/database';
import { searchSchema } from './search.controller';
import { SearchService } from './search.service';
import type { Viewer } from './viewer';

loadRootEnv();

test('esquema de búsqueda: exige texto, acota y valida tipo, orden y foro', () => {
  assert.equal(searchSchema.safeParse({ q: '   ' }).success, false);
  assert.equal(searchSchema.safeParse({ q: 'x'.repeat(201) }).success, false);
  assert.equal(searchSchema.safeParse({ q: 'dragón', tipo: 'todo' }).success, false);
  assert.equal(searchSchema.safeParse({ q: 'dragón', orden: 'fecha' }).success, false);
  assert.equal(searchSchema.safeParse({ q: 'dragón', foro: 'taberna' }).success, false);
  assert.deepEqual(searchSchema.parse({ q: ' dragón ', tipo: 'temas', limit: '10', offset: '20' }), { q: 'dragón', tipo: 'temas', limit: 10, offset: 20 });
});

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

test('solo encuentra lo que quien busca puede leer; el foro filtra con sus subforos', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const created = await createCommunity(pool, { slug: 'buscador', name: 'Buscador', host: 'buscador.test' });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const users = await pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('admin@b.test', 'Admin', 'x'), ('miembro@b.test', 'Miembro', 'x') RETURNING id`,
  );
  const [adminId, memberId] = users.rows.map((row) => row.id) as [string, string];
  await addMembership(pool, communityId, adminId, 'admin');
  await addMembership(pool, communityId, memberId);
  const category = await createCategory(pool, communityId, { name: 'General' });
  const open = await createForum(pool, communityId, { categoryId: category.id, name: 'Abierto' });
  assert.ok(open.ok);
  const sub = await createForum(pool, communityId, { categoryId: category.id, parentForumId: open.forum.id, name: 'Subforo' });
  const staff = await createForum(pool, communityId, { categoryId: category.id, name: 'Equipo' });
  assert.ok(sub.ok && staff.ok);
  await setAccess(pool, communityId, { kind: 'forum', id: staff.forum.id }, { access: 'private', visibility: 'secret' });
  for (const [forumId, title] of [
    [open.forum.id, 'Mapa del tesoro'],
    [sub.forum.id, 'Otro tesoro escondido'],
    [staff.forum.id, 'Tesoro del equipo'],
  ] as const) {
    const topic = await createTopic(pool, communityId, { forumId, authorId: adminId, title, body: `<p>${title}</p>` });
    assert.ok(topic.ok);
  }

  const service = new SearchService(pool);
  const member: Viewer = { communityId, userId: memberId, isAdmin: false };
  const admin: Viewer = { communityId, userId: adminId, isAdmin: true };

  const asMember = await service.search(member, { q: 'tesoro', tipo: 'titulos' });
  assert.ok(asMember.kind === 'titulos');
  assert.deepEqual(asMember.topics.map((topic) => topic.title).sort(), ['Mapa del tesoro', 'Otro tesoro escondido']);
  const asAdmin = await service.search(admin, { q: 'tesoro', tipo: 'mensajes' });
  assert.equal(asAdmin.total, 3);

  const inOpen = await service.search(member, { q: 'tesoro', tipo: 'temas', foro: open.forum.id });
  assert.equal(inOpen.total, 2, 'el foro y su subforo');
  const inSub = await service.search(member, { q: 'tesoro', tipo: 'temas', foro: sub.forum.id });
  assert.equal(inSub.total, 1);
  await assert.rejects(service.search(member, { q: 'tesoro', foro: staff.forum.id }), NotFoundException);
});

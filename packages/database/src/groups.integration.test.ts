import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { listUnlistedTopicIds, loadResolver, setAccess } from './access-loader';
import { createCommunity } from './communities';
import { createCategory, createForum, listForums } from './forums';
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  deleteRule,
  listGroupMembers,
  listGroups,
  listRules,
  removeGroupMember,
  setRule,
  updateGroup,
} from './groups';
import { addMembership, listCommunityMembers } from './memberships';
import { createTempDatabase, type TempDatabase } from './testing';
import { createTopic, listTopics } from './topics';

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

interface World {
  communityId: string;
  adminId: string;
  memberId: string;
  otherId: string;
  categoryId: string;
  forumId: string;
}

/** Comunidad con un administrador y dos miembros, una categoría y un foro. */
async function world(): Promise<World> {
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
  const created = await createCommunity(temp!.pool, { slug: `grupos-${n}`, name: `Grupos ${n}`, host: `grupos-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  await addMembership(temp!.pool, communityId, adminId, 'admin');
  await addMembership(temp!.pool, communityId, memberId, 'member');
  await addMembership(temp!.pool, communityId, otherId, 'member');
  const category = await createCategory(temp!.pool, communityId, { name: 'General' });
  const forum = await createForum(temp!.pool, communityId, { categoryId: category.id, name: 'Charla' });
  assert.ok(forum.ok);
  return { communityId, adminId, memberId, otherId, categoryId: category.id, forumId: forum.forum.id };
}

async function sqlCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

test('esquema: un elemento secreto tiene que ser privado (categorías, foros y temas)', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const pool = temp!.pool;
  const topic = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.memberId, title: 'T', body: 'B' });
  assert.ok(topic.ok);
  for (const [table, id] of [
    ['categories', w.categoryId],
    ['forums', w.forumId],
    ['topics', topic.topic.id],
  ] as const) {
    assert.equal(await sqlCode(pool.query(`UPDATE ${table} SET visibility = 'secret' WHERE id = $1`, [id])), '23514', table);
    await pool.query(`UPDATE ${table} SET access = 'private', visibility = 'secret' WHERE id = $1`, [id]);
  }
});

test('grupos: nombre único sin importar mayúsculas, edición, listado y borrado', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const pool = temp!.pool;
  const a = await createGroup(pool, w.communityId, { name: 'Moderadores', description: 'Equipo' });
  assert.ok(a.ok);
  assert.equal(a.group.memberCount, 0);
  assert.deepEqual(await createGroup(pool, w.communityId, { name: 'moderadores' }), { ok: false, reason: 'name_taken' });
  const b = await createGroup(pool, w.communityId, { name: 'Artistas' });
  assert.ok(b.ok);
  assert.deepEqual((await listGroups(pool, w.communityId)).map((g) => g.name), ['Artistas', 'Moderadores']);

  const renamed = await updateGroup(pool, w.communityId, a.group.id, { name: 'Staff' });
  assert.ok(renamed.ok);
  assert.equal(renamed.group.name, 'Staff');
  assert.equal(renamed.group.description, 'Equipo');
  assert.deepEqual(await updateGroup(pool, w.communityId, a.group.id, { name: 'artistas' }), { ok: false, reason: 'name_taken' });
  assert.deepEqual(await updateGroup(pool, w.communityId, '00000000-0000-0000-0000-000000000000', { name: 'x' }), {
    ok: false,
    reason: 'not_found',
  });

  assert.equal(await deleteGroup(pool, w.communityId, b.group.id), true);
  assert.equal(await deleteGroup(pool, w.communityId, b.group.id), false);
});

test('grupos: los miembros deben serlo de la comunidad, y el grupo no cruza comunidades', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const other = await world();
  const pool = temp!.pool;
  const g = await createGroup(pool, w.communityId, { name: 'Equipo' });
  assert.ok(g.ok);

  assert.equal(await addGroupMember(pool, w.communityId, g.group.id, w.memberId), 'added');
  assert.equal(await addGroupMember(pool, w.communityId, g.group.id, w.memberId), 'already_member');
  // Un miembro de otra comunidad no entra, y el grupo de A no se puede usar desde B.
  assert.equal(await addGroupMember(pool, w.communityId, g.group.id, other.memberId), 'invalid_reference');
  assert.equal(await addGroupMember(pool, other.communityId, g.group.id, other.memberId), 'invalid_reference');
  assert.equal((await listGroups(pool, w.communityId))[0]!.memberCount, 1);
  assert.equal(await listGroupMembers(pool, other.communityId, g.group.id), null);
  assert.equal((await listGroupMembers(pool, w.communityId, g.group.id))!.length, 1);

  assert.equal(await removeGroupMember(pool, w.communityId, g.group.id, w.memberId), true);
  assert.equal(await removeGroupMember(pool, w.communityId, g.group.id, w.memberId), false);

  // Si la persona deja la comunidad, sale de sus grupos.
  await addGroupMember(pool, w.communityId, g.group.id, w.otherId);
  await pool.query(`DELETE FROM memberships WHERE community_id = $1 AND user_id = $2`, [w.communityId, w.otherId]);
  assert.deepEqual(await listGroupMembers(pool, w.communityId, g.group.id), []);
});

test('reglas: fijar de nuevo sustituye, las referencias son de la comunidad y se limpian en cascada', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const other = await world();
  const pool = temp!.pool;
  const g = await createGroup(pool, w.communityId, { name: 'Equipo' });
  assert.ok(g.ok);

  const first = await setRule(pool, w.communityId, { groupId: g.group.id, forumId: w.forumId, permission: 'forum.reply', allowed: true });
  assert.ok(first.ok);
  const second = await setRule(pool, w.communityId, { groupId: g.group.id, forumId: w.forumId, permission: 'forum.reply', allowed: false });
  assert.ok(second.ok);
  const rules = await listRules(pool, w.communityId);
  assert.equal(rules.length, 1);
  assert.equal(rules[0]!.allowed, false);

  // Una regla para toda la comunidad y otra para el usuario conviven con la anterior.
  assert.ok((await setRule(pool, w.communityId, { groupId: g.group.id, permission: 'forum.lock', allowed: true })).ok);
  assert.ok((await setRule(pool, w.communityId, { userId: w.memberId, categoryId: w.categoryId, permission: 'forum.read', allowed: false })).ok);
  assert.equal((await listRules(pool, w.communityId)).length, 3);

  // Referencias de otra comunidad: rechazadas, y no queda nada a medias.
  assert.deepEqual(await setRule(pool, w.communityId, { groupId: g.group.id, forumId: other.forumId, permission: 'forum.reply', allowed: true }), {
    ok: false,
    reason: 'invalid_reference',
  });
  assert.deepEqual(await setRule(pool, other.communityId, { groupId: g.group.id, permission: 'forum.reply', allowed: true }), {
    ok: false,
    reason: 'invalid_reference',
  });
  assert.equal((await listRules(pool, w.communityId)).length, 3);
  assert.equal((await listRules(pool, other.communityId)).length, 0);

  // Un sujeto doble o un ámbito doble no son válidos.
  assert.equal(
    await sqlCode(pool.query(`INSERT INTO permission_rules (community_id, group_id, user_id, permission, allowed) VALUES ($1, $2, $3, 'x', true)`, [w.communityId, g.group.id, w.memberId])),
    '23514',
  );
  assert.equal(
    await sqlCode(pool.query(`INSERT INTO permission_rules (community_id, user_id, category_id, forum_id, permission, allowed) VALUES ($1, $2, $3, $4, 'x', true)`, [w.communityId, w.memberId, w.categoryId, w.forumId])),
    '23514',
  );

  assert.equal(await deleteRule(pool, other.communityId, rules[0]!.id), false);
  assert.equal(await deleteRule(pool, w.communityId, rules[0]!.id), true);

  // Borrar el grupo se lleva sus reglas.
  await deleteGroup(pool, w.communityId, g.group.id);
  assert.deepEqual((await listRules(pool, w.communityId)).map((r) => r.permission), ['forum.read']);
});

test('acceso real: foro privado y secreto, grupos, contadores y listados de temas', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const pool = temp!.pool;

  const open = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.otherId, title: 'Abierto', body: 'B' });
  const hidden = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.otherId, title: 'Oculto', body: 'B' });
  const shown = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.otherId, title: 'Visible privado', body: 'B' });
  const own = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.memberId, title: 'Mío secreto', body: 'B' });
  assert.ok(open.ok && hidden.ok && shown.ok && own.ok);

  assert.equal(await setAccess(pool, w.communityId, { kind: 'topic', id: hidden.topic.id }, { access: 'private', visibility: 'secret' }), true);
  assert.equal(await setAccess(pool, w.communityId, { kind: 'topic', id: shown.topic.id }, { access: 'private', visibility: 'visible' }), true);
  assert.equal(await setAccess(pool, w.communityId, { kind: 'topic', id: own.topic.id }, { access: 'private', visibility: 'secret' }), true);
  // Otra comunidad no puede tocarlo.
  const stranger = await world();
  assert.equal(await setAccess(pool, stranger.communityId, { kind: 'topic', id: hidden.topic.id }, { access: 'public', visibility: 'visible' }), false);

  const member = await loadResolver(pool, w.communityId, w.memberId, false);
  const unlisted = await listUnlistedTopicIds(pool, w.communityId, member);
  assert.deepEqual(unlisted, [hidden.topic.id]);

  // El contador y el listado de temas no revelan el secreto.
  assert.equal((await listForums(pool, w.communityId))[0]!.topicCount, 4);
  assert.equal((await listForums(pool, w.communityId, { excludeTopicIds: unlisted }))[0]!.topicCount, 3);
  const titles = (await listTopics(pool, w.communityId, w.forumId, { excludeTopicIds: unlisted })).map((x) => x.title).sort();
  assert.deepEqual(titles, ['Abierto', 'Mío secreto', 'Visible privado']);

  // Con un grupo que tenga acceso, el tema oculto aparece.
  const g = await createGroup(pool, w.communityId, { name: 'Confianza' });
  assert.ok(g.ok);
  await addGroupMember(pool, w.communityId, g.group.id, w.memberId);
  await setRule(pool, w.communityId, { groupId: g.group.id, topicId: hidden.topic.id, permission: 'forum.read', allowed: true });
  const granted = await loadResolver(pool, w.communityId, w.memberId, false);
  assert.deepEqual(await listUnlistedTopicIds(pool, w.communityId, granted), []);
  // El administrador ve todo sin reglas.
  const admin = await loadResolver(pool, w.communityId, w.adminId, true);
  assert.deepEqual(await listUnlistedTopicIds(pool, w.communityId, admin), []);

  // Foro privado: el miembro no entra hasta que su grupo tiene permiso.
  await setAccess(pool, w.communityId, { kind: 'forum', id: w.forumId }, { access: 'private', visibility: 'secret' });
  assert.deepEqual((await loadResolver(pool, w.communityId, w.otherId, false)).forumAccess(w.forumId), { allowed: false, listed: false });
  assert.deepEqual((await loadResolver(pool, w.communityId, w.memberId, false)).forumAccess(w.forumId), { allowed: false, listed: false });
  await setRule(pool, w.communityId, { groupId: g.group.id, forumId: w.forumId, permission: 'forum.read', allowed: true });
  assert.deepEqual((await loadResolver(pool, w.communityId, w.memberId, false)).forumAccess(w.forumId), { allowed: true, listed: true });
  assert.equal((await loadResolver(pool, w.communityId, w.otherId, false)).forumAccess(w.forumId)!.allowed, false);
});

test('acceso real: el aislamiento entre comunidades se mantiene en el resolutor', async (t) => {
  if (skipIfNoDb(t)) return;
  const a = await world();
  const b = await world();
  const pool = temp!.pool;
  await setAccess(pool, b.communityId, { kind: 'forum', id: b.forumId }, { access: 'private', visibility: 'secret' });
  const inA = await loadResolver(pool, a.communityId, a.memberId, false);
  assert.equal(inA.forumAccess(b.forumId), null);
  assert.equal(inA.categoryAccess(b.categoryId), null);
});

test('miembros de la comunidad: solo activos, por nombre y sin email', async (t) => {
  if (skipIfNoDb(t)) return;
  const w = await world();
  const pool = temp!.pool;
  const members = await listCommunityMembers(pool, w.communityId);
  assert.equal(members.length, 3);
  assert.deepEqual(
    members.map((m) => m.role).sort(),
    ['admin', 'member', 'member'],
  );
  assert.ok(members.every((m) => Object.keys(m).sort().join() === 'displayName,role,userId'));
  const names = members.map((m) => m.displayName.toLowerCase());
  assert.deepEqual(names, [...names].sort());

  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [w.otherId]);
  assert.equal((await listCommunityMembers(pool, w.communityId)).length, 2);

  // Otra comunidad no ve a estos miembros.
  const n = ++counter;
  const other = await createCommunity(pool, { slug: `ajena-${n}`, name: `Ajena ${n}`, host: `ajena-${n}.test` });
  assert.ok(other.ok);
  assert.deepEqual(await listCommunityMembers(pool, other.community.id), []);
});

test('grupos temporales y automáticos: la caducidad saca del grupo y las condiciones meten', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();
  const evento = await createGroup(pool, w.communityId, { name: 'Evento' });
  assert.ok(evento.ok);
  await setRule(pool, w.communityId, { groupId: evento.group.id, permission: 'forum.lock', allowed: true });

  // Temporal: con caducidad futura cuenta; pasada la fecha, ya no (ni en los permisos ni en la lista).
  assert.equal(await addGroupMember(pool, w.communityId, evento.group.id, w.memberId, new Date(Date.now() + 86_400_000)), 'added');
  assert.equal((await loadResolver(pool, w.communityId, w.memberId, false)).can('forum.lock', { forumId: w.forumId }), true);
  assert.equal(await addGroupMember(pool, w.communityId, evento.group.id, w.memberId, new Date(Date.now() - 1000)), 'already_member');
  assert.equal((await loadResolver(pool, w.communityId, w.memberId, false)).can('forum.lock', { forumId: w.forumId }), false);
  assert.deepEqual(await listGroupMembers(pool, w.communityId, evento.group.id), []);

  // Automático: entra quien tiene al menos un mensaje.
  const veteranos = await createGroup(pool, w.communityId, { name: 'Veteranos', autoMinPosts: 1 });
  assert.ok(veteranos.ok && veteranos.group.autoMinPosts === 1 && veteranos.group.memberCount === 0);
  await setRule(pool, w.communityId, { groupId: veteranos.group.id, permission: 'forum.delete', allowed: true });
  assert.equal((await loadResolver(pool, w.communityId, w.otherId, false)).can('forum.delete', { forumId: w.forumId }), false);
  const topic = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.otherId, title: 'Hola', body: 'hola' });
  assert.ok(topic.ok);
  assert.equal((await loadResolver(pool, w.communityId, w.otherId, false)).can('forum.delete', { forumId: w.forumId }), true);
  assert.equal((await listGroups(pool, w.communityId)).find((g) => g.id === veteranos.group.id)?.memberCount, 1);

  // Quitar las condiciones lo deja como un grupo normal.
  const normal = await updateGroup(pool, w.communityId, veteranos.group.id, { autoMinPosts: null });
  assert.ok(normal.ok && normal.group.autoMinPosts === null && normal.group.memberCount === 0);
});

import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { listBlockedTopicIds, loadResolver, setAccess } from './access-loader';
import { createCommunity, setCommunityStatus } from './communities';
import { createCategory, createForum } from './forums';
import { createGroup, addGroupMember, setRule } from './groups';
import { addMembership } from './memberships';
import {
  changeEmail,
  changePasswordHash,
  findAccount,
  findMemberProfile,
  listProfileCommunities,
  updateProfile,
} from './profiles';
import { createSession, deleteOtherSessions, findActiveSession } from './sessions';
import { createTempDatabase, type TempDatabase } from './testing';
import { countContentByAuthor, createPost, createTopic, listPostsByAuthor, listTopicsByAuthor } from './topics';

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

async function community(createdBy?: string): Promise<string> {
  const n = ++counter;
  const created = await createCommunity(temp!.pool, {
    slug: `perfil-${n}`,
    name: `Perfil ${n}`,
    host: `perfil-${n}.test`,
    createdBy,
  });
  assert.ok(created.ok);
  return created.community.id;
}

async function sqlCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

test('perfil: biografía y firma empiezan vacías, se cambian por separado y tienen límite', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const id = await user('ana');
  const first = await findAccount(pool, id);
  assert.equal(first!.bio, '');
  assert.equal(first!.signature, '');

  const changed = await updateProfile(pool, id, { bio: 'Hola, soy Ana' });
  assert.equal(changed!.bio, 'Hola, soy Ana');
  assert.equal(changed!.signature, '');
  assert.equal(changed!.displayName, first!.displayName);

  const both = await updateProfile(pool, id, { displayName: 'Ana B', signature: '-- Ana' });
  assert.deepEqual([both!.displayName, both!.bio, both!.signature], ['Ana B', 'Hola, soy Ana', '-- Ana']);

  // Vaciar es un cambio válido (cadena vacía, no "sin cambio").
  assert.equal((await updateProfile(pool, id, { bio: '' }))!.bio, '');

  assert.equal(await sqlCode(pool.query(`UPDATE users SET bio = $2 WHERE id = $1`, [id, 'x'.repeat(1001)])), '23514');
  assert.equal(await sqlCode(pool.query(`UPDATE users SET signature = $2 WHERE id = $1`, [id, 'x'.repeat(301)])), '23514');
  await pool.query(`UPDATE users SET bio = $2, signature = $3 WHERE id = $1`, [id, 'x'.repeat(1000), 'y'.repeat(300)]);
  // Avatar: enlace https o vacío; la base rechaza lo demás aunque se salte la API.
  assert.equal(first!.avatarUrl, '');
  const url = 'https://i.imgur.com/ana.png';
  assert.equal((await updateProfile(pool, id, { avatarUrl: url }))!.avatarUrl, url);
  assert.equal((await updateProfile(pool, id, { bio: 'otra' }))!.avatarUrl, url, 'cambiar otra cosa no lo toca');
  assert.equal((await updateProfile(pool, id, { avatarUrl: '' }))!.avatarUrl, '');
  for (const bad of ['http://i.imgur.com/a.png', 'javascript:alert(1)', 'https://a.com/a b.png', `https://a.com/${'x'.repeat(500)}`]) {
    assert.equal(await sqlCode(pool.query(`UPDATE users SET avatar_url = $2 WHERE id = $1`, [id, bad])), '23514', bad);
  }
});

test('perfil: una cuenta desactivada no tiene perfil ni se puede editar', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const id = await user('baja');
  const communityId = await community();
  await addMembership(pool, communityId, id, 'member');
  assert.ok(await findMemberProfile(pool, communityId, id));
  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [id]);
  assert.equal(await findAccount(pool, id), null);
  assert.equal(await findMemberProfile(pool, communityId, id), null);
  assert.equal(await updateProfile(pool, id, { bio: 'x' }), null);
});

test('perfil de miembro: solo si lo es de esa comunidad, con su rol', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const admin = await user('admin');
  const member = await user('miembro');
  const stranger = await user('ajeno');
  const a = await community(admin);
  const b = await community(stranger);
  await addMembership(pool, a, admin, 'admin');
  await addMembership(pool, a, member, 'member');
  await addMembership(pool, b, stranger, 'admin');
  assert.equal((await findMemberProfile(pool, a, admin))!.role, 'admin');
  assert.equal((await findMemberProfile(pool, a, member))!.role, 'member');
  assert.equal(await findMemberProfile(pool, a, stranger), null);
  assert.equal(await findMemberProfile(pool, b, member), null);
});

test('email: se cambia, y otro igual da false sin dejar nada a medias', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const a = await user('uno');
  const b = await user('dos');
  assert.equal(await changeEmail(pool, a, 'nuevo-uno@example.com'), true);
  assert.equal((await findAccount(pool, a))!.email, 'nuevo-uno@example.com');
  assert.equal(await changeEmail(pool, b, 'nuevo-uno@example.com'), false);
  assert.notEqual((await findAccount(pool, b))!.email, 'nuevo-uno@example.com');
  // Las mayúsculas las rechaza la base de datos: el email se normaliza antes de llegar aquí.
  assert.equal(await sqlCode(changeEmail(pool, b, 'Mayus@example.com')), '23514');
});

test('contraseña y sesiones: cambiar el hash y cerrar el resto de sesiones conservando la actual', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const id = await user('sesiones');
  const other = await user('otra');
  const communityId = await community();
  for (const [hash, community] of [['h-actual', null], ['h-otra', null], ['h-comunidad', communityId]] as const) {
    await createSession(pool, { tokenHash: hash, userId: id, communityId: community, ttlSeconds: 3600 });
  }
  await createSession(pool, { tokenHash: 'h-ajena', userId: other, communityId: null, ttlSeconds: 3600 });

  await changePasswordHash(pool, id, 'nuevo-hash');
  const row = await pool.query<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [id]);
  assert.equal(row.rows[0]!.password_hash, 'nuevo-hash');

  assert.equal(await deleteOtherSessions(pool, id, 'h-actual'), 2);
  assert.ok(await findActiveSession(pool, 'h-actual'));
  assert.equal(await findActiveSession(pool, 'h-otra'), null);
  assert.equal(await findActiveSession(pool, 'h-comunidad'), null);
  // Las sesiones de otras cuentas no se tocan.
  assert.ok(await findActiveSession(pool, 'h-ajena'));
});

test('comunidades del perfil: creadas y de las que es miembro, sin las suspendidas', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const me = await user('yo');
  const friend = await user('amigo');
  const created = await community(me);
  const joined = await community(friend);
  const suspended = await community(me);
  const unrelated = await community(friend);
  await addMembership(pool, created, me, 'admin');
  await addMembership(pool, joined, me, 'member');
  await addMembership(pool, suspended, me, 'admin');
  await addMembership(pool, unrelated, friend, 'admin');
  await setCommunityStatus(pool, suspended, 'suspended');

  const lists = await listProfileCommunities(pool, me);
  assert.deepEqual(lists.created.map((c) => c.id), [created]);
  assert.deepEqual(lists.memberOf.map((c) => c.id).sort(), [created, joined].sort());
  assert.match(lists.created[0]!.host ?? '', /^perfil-\d+\.test$/);
  // Una comunidad creada por alguien que no es miembro de ella sigue contando como creada.
  const orphanCreated = await community(me);
  assert.deepEqual((await listProfileCommunities(pool, me)).created.map((c) => c.id).sort(), [created, orphanCreated].sort());
  // Si la cuenta creadora se borra, la comunidad queda sin autor.
  await pool.query(`DELETE FROM users WHERE id = $1`, [me]);
  const row = await pool.query(`SELECT created_by FROM communities WHERE id = $1`, [created]);
  assert.equal(row.rows[0].created_by, null);
});

interface World {
  communityId: string;
  adminId: string;
  authorId: string;
  viewerId: string;
  forumId: string;
  secretForumId: string;
  categoryId: string;
}

/** Una comunidad con un administrador, un autor, un lector y dos foros. */
async function world(): Promise<World> {
  const pool = temp!.pool;
  const adminId = await user('admin');
  const authorId = await user('autor');
  const viewerId = await user('lector');
  const communityId = await community(adminId);
  await addMembership(pool, communityId, adminId, 'admin');
  await addMembership(pool, communityId, authorId, 'member');
  await addMembership(pool, communityId, viewerId, 'member');
  const category = await createCategory(pool, communityId, { name: 'General' });
  const forum = await createForum(pool, communityId, { categoryId: category.id, name: 'Charla' });
  const secret = await createForum(pool, communityId, { categoryId: category.id, name: 'Reservado' });
  assert.ok(forum.ok && secret.ok);
  await setAccess(pool, communityId, { kind: 'forum', id: secret.forum.id }, { access: 'private', visibility: 'secret' });
  return {
    communityId,
    adminId,
    authorId,
    viewerId,
    forumId: forum.forum.id,
    secretForumId: secret.forum.id,
    categoryId: category.id,
  };
}

test('contenido de una persona: contadores y listas respetan lo que quien mira puede abrir', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();

  const write = async (forumId: string, title: string) => {
    const r = await createTopic(pool, w.communityId, { forumId, authorId: w.authorId, title, body: `texto de ${title}` });
    assert.ok(r.ok);
    return r.topic.id;
  };
  const open = await write(w.forumId, 'Abierto');
  const hiddenTopic = await write(w.forumId, 'Tema secreto');
  const inSecretForum = await write(w.secretForumId, 'En foro reservado');
  await setAccess(pool, w.communityId, { kind: 'topic', id: hiddenTopic }, { access: 'private', visibility: 'secret' });
  // El autor responde en un tema ajeno y en uno del foro reservado.
  const adminTopic = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.adminId, title: 'Del admin', body: 'x' });
  assert.ok(adminTopic.ok);
  assert.ok((await createPost(pool, w.communityId, { topicId: adminTopic.topic.id, authorId: w.authorId, body: 'respuesta' })).ok);

  // Lo que ve el lector: sin el tema secreto ni lo del foro reservado.
  const viewer = await loadResolver(pool, w.communityId, w.viewerId, false);
  const blocked = await listBlockedTopicIds(pool, w.communityId, viewer);
  assert.deepEqual([...blocked].sort(), [hiddenTopic, inSecretForum].sort());
  assert.deepEqual(await countContentByAuthor(pool, w.communityId, w.authorId, blocked), { topics: 1, posts: 2 });
  assert.deepEqual((await listTopicsByAuthor(pool, w.communityId, w.authorId, { excludeTopicIds: blocked })).map((x) => x.title), ['Abierto']);
  const posts = await listPostsByAuthor(pool, w.communityId, w.authorId, { excludeTopicIds: blocked });
  assert.deepEqual(posts.map((p) => p.topicTitle), ['Del admin', 'Abierto']);
  assert.equal(posts[1]!.excerpt, 'texto de Abierto');

  // El administrador lo ve todo.
  const admin = await loadResolver(pool, w.communityId, w.adminId, true);
  assert.deepEqual(await listBlockedTopicIds(pool, w.communityId, admin), []);
  assert.deepEqual(await countContentByAuthor(pool, w.communityId, w.authorId, []), { topics: 3, posts: 4 });

  // El propio autor ve sus temas privados y secretos, pero no lo que hay en un foro que no puede abrir.
  const author = await loadResolver(pool, w.communityId, w.authorId, false);
  assert.deepEqual(await listBlockedTopicIds(pool, w.communityId, author), [inSecretForum]);

  // Un grupo con permiso de lectura en el foro reservado desbloquea sus temas al lector.
  const group = await createGroup(pool, w.communityId, { name: 'Dentro' });
  assert.ok(group.ok);
  await addGroupMember(pool, w.communityId, group.group.id, w.viewerId);
  await setRule(pool, w.communityId, { groupId: group.group.id, forumId: w.secretForumId, permission: 'forum.read', allowed: true });
  const granted = await loadResolver(pool, w.communityId, w.viewerId, false);
  assert.deepEqual(await listBlockedTopicIds(pool, w.communityId, granted), [hiddenTopic]);
  assert.equal(open.length > 0, true);
});

test('contenido de una persona: paginación, orden y aislamiento entre comunidades', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();
  const other = await world();
  for (let i = 1; i <= 5; i++) {
    const r = await createTopic(pool, w.communityId, { forumId: w.forumId, authorId: w.authorId, title: `Tema ${i}`, body: `Cuerpo ${i}` });
    assert.ok(r.ok);
  }
  const titles = async (options: { limit?: number; offset?: number }) =>
    (await listTopicsByAuthor(pool, w.communityId, w.authorId, options)).map((x) => x.title);
  assert.deepEqual(await titles({ limit: 2 }), ['Tema 5', 'Tema 4']);
  assert.deepEqual(await titles({ limit: 2, offset: 2 }), ['Tema 3', 'Tema 2']);
  assert.equal((await titles({ limit: 500 })).length, 5);

  // El mismo usuario en otra comunidad no mezcla contenido; y alguien ajeno a la comunidad no tiene nada.
  assert.deepEqual(await countContentByAuthor(pool, other.communityId, w.authorId), { topics: 0, posts: 0 });
  assert.deepEqual(await listTopicsByAuthor(pool, other.communityId, w.authorId), []);
  assert.deepEqual(await listPostsByAuthor(pool, other.communityId, w.authorId), []);
  assert.deepEqual(await countContentByAuthor(pool, w.communityId, other.authorId), { topics: 0, posts: 0 });
});

import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import {
  addGroupMember,
  addMembership,
  createCategory,
  createCharacter,
  createCommunity,
  createForum,
  createGroup,
  createTempDatabase,
  createTopic,
  setRule,
  type TempDatabase,
} from '@goblins/database';
import type { PasswordHasher } from '../auth/password';
import { ForumService } from '../forum/forum.service';
import type { Viewer } from '../forum/viewer';
import { createProfileSectionSchema, updateProfileSectionSchema } from '../forum/schemas';
import { AccountService } from './account.service';

loadRootEnv();

/**
 * Perfiles configurables: secciones que decide la administración, con su orden y quién ve cada
 * una. Lo que alguien no puede ver no le llega: ni en el perfil, ni los campos de esa sección en
 * GET /users/:id/fields, en el miniperfil o en Miembros.
 */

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

const hasher = {} as PasswordHasher;

test('esquemas de secciones: tipos, visibilidad, grupos y ajustes', () => {
  assert.equal(createProfileSectionSchema.safeParse({ kind: 'text', title: 'Sobre mí' }).success, true);
  assert.equal(createProfileSectionSchema.safeParse({ kind: 'otra', title: 'x' }).success, false);
  assert.equal(createProfileSectionSchema.safeParse({ kind: 'text', title: '   ' }).success, false);
  assert.equal(createProfileSectionSchema.safeParse({ kind: 'text', title: 'x', visibility: 'groups' }).success, false, 'grupos sin grupos');
  assert.equal(createProfileSectionSchema.safeParse({ kind: 'recent', title: 'x', settings: { limit: 21 } }).success, false);
  assert.equal(updateProfileSectionSchema.safeParse({}).success, false);
  assert.equal(updateProfileSectionSchema.safeParse({ visibility: 'groups', groupIds: [] }).success, false);
  assert.equal(updateProfileSectionSchema.safeParse({ visibility: 'nadie' }).success, false);
});

test('secciones del perfil: cada cual ve lo suyo y la configuración es de quien gestiona el perfil', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const created = await createCommunity(pool, { slug: 'perfiles', name: 'Perfiles', host: 'perfiles.test' });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const ids: Record<string, string> = {};
  for (const who of ['admin', 'ana', 'mod', 'master', 'bea']) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash, bio, signature) VALUES ($1, $2, 'x', $3, $4) RETURNING id`,
      [`${who}@example.com`, who, `Bio de ${who}`, `Firma de ${who}`],
    );
    ids[who] = r.rows[0]!.id;
    await addMembership(pool, communityId, ids[who]!, who === 'admin' ? 'admin' : 'member');
  }
  const viewer = (who: string): Viewer => ({ communityId, userId: ids[who]!, isAdmin: who === 'admin' });
  // mod modera (gestiona la moderación); master está en el grupo Másters.
  assert.ok((await setRule(pool, communityId, { userId: ids.mod!, permission: 'moderation.manage', allowed: true })).ok);
  const masters = await createGroup(pool, communityId, { name: 'Másters' });
  assert.ok(masters.ok);
  await addGroupMember(pool, communityId, masters.group.id, ids.master!);

  const forum = new ForumService(pool);
  const account = new AccountService(pool, hasher);

  // Solo quien gestiona el perfil la configura.
  await assert.rejects(forum.listProfileSections(viewer('ana')), ForbiddenException);
  await assert.rejects(forum.createProfileSection(viewer('ana'), { kind: 'text', title: 'x' }), ForbiddenException);
  const initial = await forum.listProfileSections(viewer('admin'));
  assert.deepEqual(
    initial.map((s) => s.kind),
    ['bio', 'signature', 'fields', 'stats', 'economy', 'communities'],
  );
  await assert.rejects(forum.createProfileSection(viewer('admin'), { kind: 'bio', title: 'Otra' }), ConflictException);

  const byKind = (kind: string) => initial.find((s) => s.kind === kind)!;
  // Biografía solo para la moderación; comunidades, para nadie más que la persona.
  await forum.updateProfileSection(viewer('admin'), byKind('bio').id, { visibility: 'moderation' });
  await forum.updateProfileSection(viewer('admin'), byKind('communities').id, { visibility: 'owner' });
  await assert.rejects(forum.updateProfileSection(viewer('admin'), byKind('stats').id, { visibility: 'groups' }), BadRequestException);

  // Secciones nuevas: rol (grupos), notas (moderación), recientes y personajes.
  const roleplay = await forum.createProfileSection(viewer('admin'), { kind: 'fields', title: 'Rol', visibility: 'groups', groupIds: [masters.group.id] });
  const notes = await forum.createProfileSection(viewer('admin'), { kind: 'text', title: 'Notas', visibility: 'moderation', settings: { placeholder: 'Para la moderación' } });
  const recent = await forum.createProfileSection(viewer('admin'), { kind: 'recent', title: 'Lo último', settings: { limit: 2, show: 'topics', placeholder: 'no aplica' } });
  assert.deepEqual(recent.settings, { limit: 2, show: 'topics' });
  await forum.createProfileSection(viewer('admin'), { kind: 'characters', title: 'Personajes' });

  // Campos: «Ciudad» sin sección (va a la primera, «Datos…», de todos) y «Clase» en «Rol» (Másters).
  const city = await forum.createProfileField(viewer('admin'), { name: 'Ciudad', kind: 'short_text', appliesTo: 'account' });
  const klass = await forum.createProfileField(viewer('admin'), { name: 'Clase', kind: 'short_text', appliesTo: 'account', sectionId: roleplay.id });
  // Un campo solo va en una sección de campos.
  await assert.rejects(forum.updateProfileField(viewer('admin'), city.id, { sectionId: notes.id }), BadRequestException);
  await forum.setMyFields(viewer('ana'), { [city.id]: 'Madrid', [klass.id]: 'Bardo' });

  // Texto libre: lo escribe cada uno, sin scripts.
  const written = await forum.setMyProfileText(viewer('ana'), notes.id, '<p>Hola</p><script>alert(1)</script>');
  assert.equal(written.body.includes('<script'), false);
  assert.ok(written.body.includes('Hola'));
  await assert.rejects(forum.setMyProfileText(viewer('ana'), roleplay.id, '<p>x</p>'), NotFoundException, 'solo en las de texto');

  // Algo que mostrar en «recientes» y en «personajes».
  const category = await createCategory(pool, communityId, { name: 'General' });
  const room = await createForum(pool, communityId, { categoryId: category.id, name: 'Taberna' });
  assert.ok(room.ok);
  for (const title of ['Uno', 'Dos', 'Tres']) {
    assert.ok((await createTopic(pool, communityId, { forumId: room.forum.id, authorId: ids.ana!, title, body: '<p>x</p>' })).ok);
  }
  assert.ok((await createCharacter(pool, communityId, ids.ana!, { name: 'Elara' })).ok);

  const kinds = async (who: string) => (await account.getProfile(viewer(who), ids.ana!)).sections.map((s) => s.title);

  // bea (miembro normal): sin biografía, sin comunidades, sin «Rol» ni «Notas».
  const forBea = await account.getProfile(viewer('bea'), ids.ana!);
  assert.deepEqual(forBea.sections.map((s) => s.title), ['Firma', 'Datos en esta comunidad', 'Actividad', 'Puntos e inventario', 'Lo último', 'Personajes']);
  assert.equal(forBea.bio, '', 'lo de una sección que no ve no le llega');
  assert.deepEqual(forBea.communities, { created: [], memberOf: [] });
  assert.equal(forBea.signature, 'Firma de ana');
  const data = forBea.sections.find((s) => s.kind === 'fields')!;
  assert.deepEqual(data.fieldIds, [city.id]);
  assert.deepEqual(data.fields, [{ fieldId: city.id, value: 'Madrid' }]);
  assert.equal(data.restricted, false);
  const last = forBea.sections.find((s) => s.kind === 'recent')!;
  assert.deepEqual(last.recent!.topics.map((topic) => topic.title), ['Tres', 'Dos'], 'límite 2, solo temas');
  assert.deepEqual(last.recent!.posts, []);
  assert.deepEqual(forBea.sections.find((s) => s.kind === 'characters')!.characters!.map((c) => c.name), ['Elara']);

  // master (grupo Másters): además «Rol», con su campo.
  assert.deepEqual(await kinds('master'), ['Firma', 'Datos en esta comunidad', 'Actividad', 'Puntos e inventario', 'Rol', 'Lo último', 'Personajes']);
  const role = (await account.getProfile(viewer('master'), ids.ana!)).sections.find((s) => s.title === 'Rol')!;
  assert.deepEqual([role.restricted, role.visibility, role.fields], [true, 'groups', [{ fieldId: klass.id, value: 'Bardo' }]]);

  // mod (moderación): biografía y notas, pero no «Rol» ni comunidades.
  const forMod = await account.getProfile(viewer('mod'), ids.ana!);
  assert.deepEqual(forMod.sections.map((s) => s.title), ['Biografía', 'Firma', 'Datos en esta comunidad', 'Actividad', 'Puntos e inventario', 'Notas', 'Lo último', 'Personajes']);
  assert.equal(forMod.bio, 'Bio de ana');
  assert.equal(forMod.sections.find((s) => s.title === 'Notas')!.text, written.body);

  // Ana y la administración lo ven todo (con el texto de ayuda de las de texto).
  const all = ['Biografía', 'Firma', 'Datos en esta comunidad', 'Actividad', 'Puntos e inventario', 'Comunidades', 'Rol', 'Notas', 'Lo último', 'Personajes'];
  assert.deepEqual(await kinds('ana'), all);
  assert.deepEqual(await kinds('admin'), all);
  const own = await account.getProfile(viewer('ana'), ids.ana!);
  assert.equal(own.sections.find((s) => s.title === 'Notas')!.placeholder, 'Para la moderación');
  assert.equal(own.communities.memberOf.length, 1);

  // Los valores de los campos siguen la misma regla en /users/:id/fields, el miniperfil y Miembros.
  const fieldsFor = async (who: string) => (await forum.fieldValuesOf(viewer(who), { userId: ids.ana! })).map((v) => v.value).sort();
  assert.deepEqual(await fieldsFor('bea'), ['Madrid']);
  assert.deepEqual(await fieldsFor('master'), ['Bardo', 'Madrid']);
  assert.deepEqual(await fieldsFor('ana'), ['Bardo', 'Madrid']);
  const posts = await pool.query<{ id: string; authorId: string; characterId: null }>(
    `SELECT id, author_id AS "authorId", character_id AS "characterId" FROM posts WHERE community_id = $1`,
    [communityId],
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mini = async (who: string) => (await forum.miniprofiles(viewer(who), posts.rows as any)).users[ids.ana!]!.fields.map((f) => f.value).sort();
  assert.deepEqual(await mini('bea'), ['Madrid']);
  assert.deepEqual(await mini('master'), ['Bardo', 'Madrid']);
  const directory = async (who: string) =>
    (await account.directory(viewer(who), {})).members.find((m) => m.id === ids.ana!)!.fields;
  assert.deepEqual(await directory('bea'), { [city.id]: 'Madrid' });
  assert.deepEqual(await directory('master'), { [city.id]: 'Madrid', [klass.id]: 'Bardo' });

  // Ordenar y borrar: sin secciones de campos, los campos vuelven a verse como antes (todos).
  const order = await forum.reorderProfileSections(viewer('admin'), [notes.id]);
  assert.equal(order[0]!.id, notes.id);
  await forum.deleteProfileSection(viewer('admin'), roleplay.id);
  // Al borrar «Rol», Clase pasa a la primera sección de campos (de todos): bea ya la ve.
  assert.deepEqual(await fieldsFor('bea'), ['Bardo', 'Madrid']);
  await forum.updateProfileSection(viewer('admin'), byKind('fields').id, { visibility: 'owner' });
  assert.deepEqual(await fieldsFor('bea'), []);
  // Sin ninguna sección de campos, los campos se ven como antes (todos los miembros).
  await forum.deleteProfileSection(viewer('admin'), byKind('fields').id);
  assert.deepEqual(await fieldsFor('bea'), ['Bardo', 'Madrid']);
  await assert.rejects(forum.deleteProfileSection(viewer('admin'), byKind('fields').id), NotFoundException);
});

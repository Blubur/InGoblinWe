import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { createCommunity } from './communities';
import { addGroupMember, createGroup } from './groups';
import { addMembership } from './memberships';
import { createProfileField, listProfileFields, updateProfileField } from './profile-fields';
import {
  createProfileSection,
  deleteProfileSection,
  listProfileSectionTexts,
  listProfileSections,
  listUserGroupIds,
  reorderProfileSections,
  setProfileSectionText,
  updateProfileSection,
} from './profile-sections';
import { createTempDatabase, type TempDatabase } from './testing';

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
  const created = await createCommunity(temp!.pool, { slug: `secciones-${n}`, name: `Secciones ${n}`, host: `secciones-${n}.test` });
  assert.ok(created.ok);
  return created.community.id;
}

test('secciones del perfil: cada comunidad nueva empieza con las de siempre, en orden', async (t) => {
  if (skipIfNoDb(t)) return;
  const sections = await listProfileSections(temp!.pool, await community());
  assert.deepEqual(
    sections.map((s) => [s.kind, s.title, s.position, s.visibility]),
    [
      ['bio', 'Biografía', 0, 'members'],
      ['signature', 'Firma', 1, 'members'],
      ['fields', 'Datos en esta comunidad', 2, 'members'],
      ['stats', 'Actividad', 3, 'members'],
      ['economy', 'Puntos e inventario', 4, 'members'],
      ['communities', 'Comunidades', 5, 'members'],
    ],
  );
});

test('secciones del perfil: crear, tipos únicos, visibilidad por grupos, orden y borrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const communityId = await community();

  // Al final si no se da posición.
  const recent = await createProfileSection(pool, communityId, { kind: 'recent', title: 'Lo último', settings: { limit: 3, show: 'topics' } });
  assert.ok(recent.ok);
  assert.equal(recent.section.position, 6);
  assert.deepEqual(recent.section.settings, { limit: 3, show: 'topics' });

  // bio, recent… solo una vez; fields y text, las que se quiera.
  assert.deepEqual(await createProfileSection(pool, communityId, { kind: 'bio', title: 'Otra bio' }), { ok: false, reason: 'duplicate' });
  assert.deepEqual(await createProfileSection(pool, communityId, { kind: 'recent', title: 'Otra' }), { ok: false, reason: 'duplicate' });
  const text1 = await createProfileSection(pool, communityId, { kind: 'text', title: 'Sobre mí' });
  const text2 = await createProfileSection(pool, communityId, { kind: 'text', title: 'Notas', visibility: 'moderation' });
  assert.ok(text1.ok && text2.ok);
  assert.equal(text2.section.visibility, 'moderation');

  // Los grupos solo se guardan con visibilidad «groups».
  const group = await createGroup(pool, communityId, { name: 'Másters' });
  assert.ok(group.ok);
  const onlyMasters = await updateProfileSection(pool, communityId, text1.section.id, { visibility: 'groups', groupIds: [group.group.id] });
  assert.deepEqual([onlyMasters!.visibility, onlyMasters!.groupIds], ['groups', [group.group.id]]);
  const back = await updateProfileSection(pool, communityId, text1.section.id, { visibility: 'members' });
  assert.deepEqual([back!.visibility, back!.groupIds], ['members', []]);
  assert.equal((await updateProfileSection(pool, communityId, text1.section.id, { title: 'Sobre mí (rol)' }))!.title, 'Sobre mí (rol)');
  assert.equal(await updateProfileSection(pool, await community(), text1.section.id, { title: 'x' }), null, 'otra comunidad');

  // Orden: las dadas primero y el resto detrás, en el suyo.
  const before = await listProfileSections(pool, communityId);
  const ordered = await reorderProfileSections(pool, communityId, [text2.section.id, before[3]!.id]);
  assert.deepEqual(
    ordered.map((s) => s.id),
    [text2.section.id, before[3]!.id, ...before.filter((s) => s.id !== text2.section.id && s.id !== before[3]!.id).map((s) => s.id)],
  );
  assert.deepEqual(
    ordered.map((s) => s.position),
    ordered.map((_, i) => i),
  );

  assert.equal(await deleteProfileSection(pool, communityId, recent.section.id), true);
  assert.equal(await deleteProfileSection(pool, communityId, recent.section.id), false);
  // Borrada la de «recientes», se puede volver a crear.
  assert.ok((await createProfileSection(pool, communityId, { kind: 'recent', title: 'Lo último' })).ok);
});

test('secciones del perfil: campos agrupados (borrar la sección los deja sin sección) y textos de cada miembro', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const communityId = await community();
  const ana = await user('ana');
  await addMembership(pool, communityId, ana, 'member');

  const contact = await createProfileSection(pool, communityId, { kind: 'fields', title: 'Contacto', visibility: 'owner' });
  assert.ok(contact.ok);
  const discord = await createProfileField(pool, communityId, { name: 'Discord', kind: 'short_text', appliesTo: 'account', sectionId: contact.section.id });
  const race = await createProfileField(pool, communityId, { name: 'Raza', kind: 'short_text', appliesTo: 'account' });
  // Los de personaje nunca tienen sección.
  const sheet = await createProfileField(pool, communityId, { name: 'Clase', kind: 'short_text', appliesTo: 'character', sectionId: contact.section.id });
  assert.ok(discord.ok && race.ok && sheet.ok);
  assert.equal(discord.field.sectionId, contact.section.id);
  assert.equal(race.field.sectionId, null);
  assert.equal(sheet.field.sectionId, null);

  // Mover un campo: solo cambia si se pide; null lo deja sin sección.
  const moved = await updateProfileField(pool, communityId, race.field.id, { sectionId: contact.section.id });
  assert.ok(moved.ok);
  assert.equal(moved.field.sectionId, contact.section.id);
  const renamed = await updateProfileField(pool, communityId, race.field.id, { name: 'Especie' });
  assert.ok(renamed.ok);
  assert.equal(renamed.field.sectionId, contact.section.id, 'cambiar otra cosa no la toca');
  const cleared = await updateProfileField(pool, communityId, race.field.id, { sectionId: null });
  assert.ok(cleared.ok);
  assert.equal(cleared.field.sectionId, null);
  // Una sección de otra comunidad no vale.
  const other = await community();
  const foreign = (await listProfileSections(pool, other)).find((s) => s.kind === 'fields')!;
  assert.deepEqual(await updateProfileField(pool, communityId, race.field.id, { sectionId: foreign.id }), { ok: false, reason: 'bad_section' });

  // Borrar la sección: el campo sigue, sin sección.
  assert.equal(await deleteProfileSection(pool, communityId, contact.section.id), true);
  const fields = await listProfileFields(pool, communityId);
  assert.equal(fields.find((f) => f.id === discord.field.id)!.sectionId, null);

  // Textos: se guardan, se cambian y vacío los borra; con la sección se van.
  const about = await createProfileSection(pool, communityId, { kind: 'text', title: 'Sobre mí' });
  assert.ok(about.ok);
  await setProfileSectionText(pool, communityId, about.section.id, ana, '<p>Hola</p>');
  await setProfileSectionText(pool, communityId, about.section.id, ana, '<p>Hola de nuevo</p>');
  assert.deepEqual([...(await listProfileSectionTexts(pool, communityId, ana))], [[about.section.id, '<p>Hola de nuevo</p>']]);
  await setProfileSectionText(pool, communityId, about.section.id, ana, '');
  assert.equal((await listProfileSectionTexts(pool, communityId, ana)).size, 0);
  await setProfileSectionText(pool, communityId, about.section.id, ana, '<p>Otra vez</p>');
  await deleteProfileSection(pool, communityId, about.section.id);
  assert.equal((await listProfileSectionTexts(pool, communityId, ana)).size, 0);
});

test('secciones del perfil: los grupos de una persona', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const communityId = await community();
  const bea = await user('bea');
  await addMembership(pool, communityId, bea, 'member');
  const masters = await createGroup(pool, communityId, { name: 'Másters' });
  const others = await createGroup(pool, communityId, { name: 'Otros' });
  // Automático: cualquiera con 0 días ya cumple.
  const everyone = await createGroup(pool, communityId, { name: 'Todos', autoMinDays: 0 });
  assert.ok(masters.ok && others.ok && everyone.ok);
  await addGroupMember(pool, communityId, masters.group.id, bea);
  assert.deepEqual((await listUserGroupIds(pool, communityId, bea)).sort(), [masters.group.id, everyone.group.id].sort());
});

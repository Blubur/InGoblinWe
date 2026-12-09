import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { backupLines, backupTables, BACKUP_EXCLUDED_TABLES, restoreBackup } from './backup';
import { createCommunity } from './communities';
import { createCategory, createForum } from './forums';
import { addMembership } from './memberships';
import { listProfileSections } from './profile-sections';
import { createTempDatabase, type TempDatabase } from './testing';
import { createPost, createTopic } from './topics';

loadRootEnv();

let source: TempDatabase | undefined;
let target: TempDatabase | undefined;
let skipReason: string | undefined;

before(async () => {
  const a = await createTempDatabase(process.env.DATABASE_URL);
  if (!a.db) {
    skipReason = a.skipReason;
    return;
  }
  source = a.db;
  const b = await createTempDatabase(process.env.DATABASE_URL, { migrate: false });
  if (!b.db) {
    skipReason = b.skipReason;
    return;
  }
  target = b.db;
});

after(async () => {
  await source?.drop();
  await target?.drop();
});

function skipIfNoDb(t: TestContext): boolean {
  if (!skipReason) return false;
  t.skip(skipReason);
  return true;
}

async function collect(lines: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const line of lines) out.push(line);
  return out;
}

async function* fromArray(lines: string[]): AsyncGenerator<string> {
  for (const line of lines) yield line.replace(/\n$/, '');
}

test('las tablas salen ordenadas: cada una después de las que referencia', async (t) => {
  if (skipIfNoDb(t)) return;
  const tables = await backupTables(source!.pool);
  const names = tables.map((table) => table.name);
  for (const excluded of BACKUP_EXCLUDED_TABLES) assert.ok(!names.includes(excluded), excluded);
  assert.ok(names.indexOf('users') < names.indexOf('memberships'));
  assert.ok(names.indexOf('communities') < names.indexOf('forums'));
  assert.ok(names.indexOf('topics') < names.indexOf('posts'));
  assert.deepEqual(tables.find((table) => table.name === 'forums')!.selfReferences, [['parent_forum_id', 'id']]);
  assert.ok(!tables.find((table) => table.name === 'posts')!.columns.includes('search_vector'));
});

test('copia y restauración de toda la plataforma', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = source!.pool;
  const created = await createCommunity(pool, { slug: 'copia', name: 'Copia', host: 'copia.test' });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const users = await pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash) VALUES ('a@copia.test', 'Ana', 'h1'), ('b@copia.test', 'Bea', 'h2') RETURNING id`,
  );
  const [ana, bea] = users.rows.map((row) => row.id) as [string, string];
  await addMembership(pool, communityId, ana, 'admin');
  await addMembership(pool, communityId, bea);
  await pool.query(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, 'x', now() + interval '1 day')`, [ana]).catch(() => undefined);
  const category = await createCategory(pool, communityId, { name: 'General' });
  // Subforo creado antes que su padre en orden de id no importa: se ordena por padres.
  const parent = await createForum(pool, communityId, { categoryId: category.id, name: 'Padre' });
  assert.ok(parent.ok);
  const child = await createForum(pool, communityId, { categoryId: category.id, parentForumId: parent.forum.id, name: 'Hijo' });
  assert.ok(child.ok);
  const grandchild = await createForum(pool, communityId, { categoryId: category.id, parentForumId: child.forum.id, name: 'Nieto' });
  assert.ok(grandchild.ok);
  const topic = await createTopic(pool, communityId, { forumId: grandchild.forum.id, authorId: ana, title: 'Hola', body: '<p>Primer mensaje con "comillas" y ñ</p>' });
  assert.ok(topic.ok);
  for (let i = 0; i < 3; i++) {
    const post = await createPost(pool, communityId, { topicId: topic.topic.id, authorId: bea, body: `<p>Respuesta ${i}</p>` });
    assert.ok(post.ok);
  }
  const sectionsBefore = await listProfileSections(pool, communityId);
  assert.ok(sectionsBefore.length > 0, 'el disparador siembra las secciones del perfil');

  const lines = await collect(backupLines(pool, new Date('2026-12-09T12:00:00Z')));
  const header = JSON.parse(lines[0]!);
  assert.equal(header.formato, 'goblins-copia');
  assert.equal(header.creada, '2026-12-09T12:00:00.000Z');
  assert.ok(header.migraciones.includes('0046_search.sql'));
  assert.ok(lines.every((line) => line.endsWith('\n')));
  assert.ok(!lines.some((line) => line.includes('"tabla":"sessions"')));
  const end = JSON.parse(lines[lines.length - 1]!);
  assert.equal(end.fin, true);
  assert.equal(end.filas.posts, 4);
  assert.equal(end.filas.forums, 3);

  // Una copia cortada no se restaura (y no deja nada).
  await assert.rejects(restoreBackup(target!.pool, fromArray(lines.slice(0, -1))), /incompleta/);
  const empty = await target!.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  assert.equal(empty.rows[0]!.n, 0);

  const result = await restoreBackup(target!.pool, fromArray(lines));
  assert.equal(result.creada, '2026-12-09T12:00:00.000Z');
  assert.deepEqual(result.filas, end.filas);
  assert.deepEqual(result.migracionesDespues, []);

  const restored = target!.pool;
  const compare = async (sql: string) => {
    const [a, b] = await Promise.all([pool.query(sql), restored.query(sql)]);
    assert.deepEqual(b.rows, a.rows, sql);
  };
  await compare('SELECT id, email, display_name, password_hash, created_at FROM users ORDER BY email');
  await compare('SELECT id, name, parent_forum_id FROM forums ORDER BY name');
  await compare('SELECT id, seq, body, author_id FROM posts ORDER BY seq');
  await compare('SELECT community_id, user_id, role FROM memberships ORDER BY user_id');
  const sectionsAfter = await listProfileSections(restored, communityId);
  assert.equal(sectionsAfter.length, sectionsBefore.length, 'sin secciones duplicadas por el disparador');

  // Los contadores siguen después de lo restaurado y la búsqueda funciona.
  const more = await createPost(restored, communityId, { topicId: topic.topic.id, authorId: ana, body: '<p>Después de restaurar</p>' });
  assert.ok(more.ok);
  const seqs = await restored.query<{ max: string }>('SELECT max(seq)::text AS max FROM posts');
  const original = await pool.query<{ max: string }>('SELECT max(seq)::text AS max FROM posts');
  assert.ok(BigInt(seqs.rows[0]!.max) > BigInt(original.rows[0]!.max));

  // Restaurar encima de datos: se niega.
  await assert.rejects(restoreBackup(restored, fromArray(lines)), /no está vacía/);
});

import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { createCommunity } from './communities';
import {
  createCustomizationFile,
  CUSTOMIZATION_LIMITS,
  customizationUsage,
  deleteCustomizationFile,
  findCustomizationFile,
  findCustomizationVersion,
  isValidCustomizationPath,
  listCustomizationFiles,
  listCustomizationVersions,
  moveCustomizationFile,
  saveCustomizationFile,
  activateCustomizationPublication,
  createCustomizationPublication,
  deactivateCustomizationPublications,
  findActiveCustomizationPublication,
  KEEP_PUBLICATIONS,
  listCustomizationPublications,
  findPublishedPage,
} from './customization';
import { createTempDatabase, type TempDatabase } from './testing';

loadRootEnv();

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

async function setup(): Promise<{ communityId: string; userId: string }> {
  const n = ++counter;
  const created = await createCommunity(temp!.pool, { slug: `pers-${n}`, name: `Pers ${n}`, host: `pers-${n}.test` });
  assert.ok(created.ok);
  const user = await temp!.pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
    [`pers${n}@example.com`, `Admin ${n}`],
  );
  return { communityId: created.community.id, userId: user.rows[0]!.id };
}

test('rutas: carpetas y extensiones permitidas, sin subir de carpeta ni archivos ocultos', () => {
  for (const ok of ['styles/main.css', 'styles/parts/_vars.scss', 'config/theme.json', 'pages/normas.md', 'templates/header.html', 'scripts/a.b.js', 'icons/dado.svg']) {
    assert.equal(isValidCustomizationPath(ok), true, ok);
  }
  for (const bad of ['main.css', 'styles/', 'styles/x.exe', 'otros/x.css', 'styles/../x.css', 'styles/.oculto.css', '/styles/x.css', 'styles/x.css/', 'styles/a b.css', `styles/${'x'.repeat(200)}.css`]) {
    assert.equal(isValidCustomizationPath(bad), false, bad);
  }
});

test('archivos: crear, guardar versiones, conflicto, mover, restaurar y borrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const { communityId, userId } = await setup();

  const created = await createCustomizationFile(pool, communityId, { path: 'styles/main.css', content: 'a{}', userId });
  assert.ok(created.ok);
  assert.equal(created.file.version, 1);
  assert.equal(created.file.size, 3);
  assert.deepEqual(await createCustomizationFile(pool, communityId, { path: 'styles/MAIN.css', userId }), { ok: false, reason: 'duplicate' });

  const v2 = await saveCustomizationFile(pool, communityId, created.file.id, { content: 'b{}', userId, baseVersion: 1 });
  assert.ok(v2.ok);
  assert.equal(v2.file.version, 2);
  // Guardar sobre una versión vieja avisa del conflicto.
  assert.deepEqual(await saveCustomizationFile(pool, communityId, created.file.id, { content: 'c{}', userId, baseVersion: 1 }), {
    ok: false,
    reason: 'conflict',
    currentVersion: 2,
  });
  // Guardar lo mismo no crea versión.
  const same = await saveCustomizationFile(pool, communityId, created.file.id, { content: 'b{}', userId });
  assert.ok(same.ok);
  assert.equal(same.file.version, 2);

  const versions = await listCustomizationVersions(pool, communityId, created.file.id);
  assert.deepEqual(versions.map((v) => v.version), [2, 1]);
  assert.equal(await findCustomizationVersion(pool, communityId, created.file.id, 1), 'a{}');

  const moved = await moveCustomizationFile(pool, communityId, created.file.id, 'styles/partes/main.css', userId);
  assert.ok(moved.ok);
  assert.equal(moved.file.path, 'styles/partes/main.css');
  const other = await createCustomizationFile(pool, communityId, { path: 'styles/otro.css', userId });
  assert.ok(other.ok);
  assert.deepEqual(await moveCustomizationFile(pool, communityId, other.file.id, 'styles/partes/main.css', userId), {
    ok: false,
    reason: 'duplicate',
  });

  assert.deepEqual((await listCustomizationFiles(pool, communityId)).map((f) => f.path), ['styles/otro.css', 'styles/partes/main.css']);
  assert.deepEqual(await customizationUsage(pool, communityId), { files: 2, chars: 3 });

  assert.equal(await deleteCustomizationFile(pool, communityId, other.file.id), true);
  assert.equal(await findCustomizationFile(pool, communityId, other.file.id), null);
  assert.equal(await deleteCustomizationFile(pool, communityId, other.file.id), false);
});

test('archivos: límites de tamaño y aislamiento entre comunidades', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const one = await setup();
  const two = await setup();
  const big = 'x'.repeat(CUSTOMIZATION_LIMITS.maxFileChars + 1);
  assert.deepEqual(await createCustomizationFile(pool, one.communityId, { path: 'styles/a.css', content: big, userId: one.userId }), {
    ok: false,
    reason: 'too_large',
  });
  const created = await createCustomizationFile(pool, one.communityId, { path: 'styles/a.css', content: 'a', userId: one.userId });
  assert.ok(created.ok);
  // Otra comunidad no lo ve ni lo toca, y puede tener la misma ruta.
  assert.equal(await findCustomizationFile(pool, two.communityId, created.file.id), null);
  assert.deepEqual(await saveCustomizationFile(pool, two.communityId, created.file.id, { content: 'z', userId: two.userId }), {
    ok: false,
    reason: 'not_found',
    currentVersion: undefined,
  });
  assert.equal(await deleteCustomizationFile(pool, two.communityId, created.file.id), false);
  assert.ok((await createCustomizationFile(pool, two.communityId, { path: 'styles/a.css', userId: two.userId })).ok);
  assert.equal((await listCustomizationVersions(pool, two.communityId, created.file.id)).length, 0);
});

test('publicaciones: una activa, volver a una anterior, quitar y aislamiento', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const { communityId, userId } = await setup();
  const other = await setup();
  assert.equal(await findActiveCustomizationPublication(pool, communityId), null);

  const first = await createCustomizationPublication(pool, communityId, { css: 'a{}', js: '', library: 'bulma', userId });
  const second = await createCustomizationPublication(pool, communityId, { css: 'b{}', js: 'x()', library: 'ninguna', userId });
  assert.equal((await findActiveCustomizationPublication(pool, communityId))!.id, second.id);
  const list = await listCustomizationPublications(pool, communityId);
  assert.deepEqual(list.map((p) => [p.id, p.isActive]), [[second.id, true], [first.id, false]]);
  assert.equal(list[1]!.cssSize, 3);

  // Zonas y páginas: las zonas y los títulos vienen con la publicación; cada página, aparte.
  const third = await createCustomizationPublication(pool, communityId, {
    css: '',
    js: '',
    library: 'ninguna',
    zones: { header: '<p>Hola</p>' },
    variables: { banner: '<b>Hola</b>', anio: 2026 },
    pages: { normas: { title: 'Normas', html: '<h2>Normas</h2>' }, 'guia/inicio': { title: 'Guía', html: '<p>g</p>' } },
    userId,
  });
  assert.deepEqual(third.zones, { header: '<p>Hola</p>' });
  assert.deepEqual(third.variables, { banner: '<b>Hola</b>', anio: 2026 });
  assert.deepEqual(third.pageTitles, { normas: 'Normas', 'guia/inicio': 'Guía' });
  assert.deepEqual(await findPublishedPage(pool, communityId, 'guia/inicio'), { title: 'Guía', html: '<p>g</p>' });
  assert.equal(await findPublishedPage(pool, communityId, 'nada'), null);
  assert.equal(await findPublishedPage(pool, other.communityId, 'normas'), null);
  assert.deepEqual(second.zones, {}, 'sin zonas: objeto vacío');

  assert.equal(await activateCustomizationPublication(pool, communityId, first.id), true);
  assert.equal(await findPublishedPage(pool, communityId, 'normas'), null, 'la página era de otra publicación');
  assert.equal((await findActiveCustomizationPublication(pool, communityId))!.library, 'bulma');
  assert.equal(await activateCustomizationPublication(pool, other.communityId, first.id), false, 'otra comunidad no la toca');
  assert.equal(await findActiveCustomizationPublication(pool, other.communityId), null);

  await deactivateCustomizationPublications(pool, communityId);
  assert.equal(await findActiveCustomizationPublication(pool, communityId), null);
  assert.equal((await listCustomizationPublications(pool, communityId)).length, 3);

  for (let i = 0; i < KEEP_PUBLICATIONS + 3; i++) {
    await createCustomizationPublication(pool, communityId, { css: `${i}`, js: '', library: 'ninguna', userId });
  }
  assert.equal((await listCustomizationPublications(pool, communityId)).length, KEEP_PUBLICATIONS);
});

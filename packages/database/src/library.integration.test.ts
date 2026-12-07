import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { createCommunity } from './communities';
import { ensureMainEnvironment } from './customization';
import {
  addLibraryVersion,
  closeLibraryReport,
  countLibraryUpdates,
  createLibraryResource,
  deleteLibraryInstall,
  findLibraryInstall,
  findLibraryResource,
  getLibraryVersion,
  LIBRARY_LIMITS,
  listLibraryInstalls,
  listLibraryReports,
  listLibraryResources,
  listLibraryVersions,
  listPendingLibraryVersions,
  recordLibraryInstall,
  reportLibraryResource,
  reviewLibraryVersion,
  setLibraryResourceFeatured,
  setLibraryResourceStatus,
  updateLibraryResource,
} from './library';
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

async function world(): Promise<{ authorId: string; otherId: string; communityId: string; otherCommunityId: string }> {
  const n = ++counter;
  const user = async (label: string): Promise<string> => {
    const r = await temp!.pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
      [`${label}${n}@example.com`, `${label} ${n}`],
    );
    return r.rows[0]!.id;
  };
  const authorId = await user('autora');
  const otherId = await user('otra');
  const a = await createCommunity(temp!.pool, { slug: `bib-a-${n}`, name: `Biblio A ${n}`, host: `bib-a-${n}.test` });
  const b = await createCommunity(temp!.pool, { slug: `bib-b-${n}`, name: `Biblio B ${n}`, host: `bib-b-${n}.test` });
  assert.ok(a.ok && b.ok);
  return { authorId, otherId, communityId: a.community.id, otherCommunityId: b.community.id };
}

const META = {
  name: 'Bosque',
  summary: 'Un tema verde',
  description: 'Hojas y musgo',
  tags: ['verde', 'rol'],
  license: 'CC BY 4.0',
  previewUrls: ['https://example.com/captura.png'],
};

const FILES = [
  { path: 'styles/main.css', content: 'body { color: green; }' },
  { path: 'templates/portada.html', content: '<h1>{{ comunidad.nombre }}</h1>' },
];

test('recursos: publicar, catálogo, versiones y revisión', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();

  // Un tema sin JS sale aprobado y visible.
  const theme = await createLibraryResource(
    pool,
    { ...META, kind: 'tema', authorUserId: w.authorId, originCommunityId: w.communityId, extensionKey: null },
    { label: '1.0.0', changelog: 'Primera', files: FILES, hasScripts: false, needsReview: false, userId: w.authorId },
  );
  assert.ok(theme.ok);
  assert.equal(theme.resource.latestVersion, 1);
  assert.equal(theme.resource.latestLabel, '1.0.0');
  assert.equal(theme.resource.authorName, `autora ${counter}`);
  assert.equal(theme.resource.originCommunityName, `Biblio A ${counter}`);
  assert.deepEqual(theme.resource.tags, ['verde', 'rol']);
  assert.equal(theme.version.reviewStatus, 'aprobada');
  assert.equal(theme.version.fileCount, 2);
  assert.equal(theme.version.size, FILES[0]!.content.length + FILES[1]!.content.length);

  // Una extensión queda pendiente: no sale en el catálogo, sí en «mis recursos» y en la cola.
  const extension = await createLibraryResource(
    pool,
    { ...META, name: 'Saludo', kind: 'extension', authorUserId: w.authorId, originCommunityId: w.communityId, extensionKey: 'saludo' },
    { label: '1.0.0', changelog: '', files: [{ path: 'manifest.json', content: '{}' }], hasScripts: true, needsReview: true, userId: w.authorId },
  );
  assert.ok(extension.ok);
  assert.equal(extension.resource.latestVersion, 0);
  assert.equal(extension.resource.pendingVersions, 1);

  const catalog = await listLibraryResources(pool, { search: 'Bosque' });
  assert.deepEqual(catalog.resources.map((r) => r.id), [theme.resource.id]);
  assert.equal((await listLibraryResources(pool, { search: 'Saludo' })).total, 0);
  assert.equal((await listLibraryResources(pool, { authorUserId: w.authorId })).total, 2);
  // Busca también en las etiquetas, y los comodines de LIKE se toman como texto.
  assert.ok((await listLibraryResources(pool, { search: 'ROL', kind: 'tema' })).resources.some((r) => r.id === theme.resource.id));
  assert.equal((await listLibraryResources(pool, { search: '%' })).resources.some((r) => r.id === theme.resource.id), false);

  const pending = await listPendingLibraryVersions(pool);
  const mine = pending.find((v) => v.resourceId === extension.resource.id);
  assert.ok(mine);
  assert.deepEqual(mine.paths, ['manifest.json']);
  assert.equal(mine.resourceKind, 'extension');

  // Mientras haya una pendiente no se manda otra que también necesite revisión.
  const blocked = await addLibraryVersion(pool, extension.resource.id, {
    label: '1.0.1',
    changelog: '',
    files: [{ path: 'manifest.json', content: '{}' }],
    hasScripts: true,
    needsReview: true,
    userId: w.authorId,
  });
  assert.deepEqual(blocked, { ok: false, reason: 'pending_exists' });

  // Rechazar no la hace visible; aprobar sí, y pasa a ser la última.
  const rejected = await reviewLibraryVersion(pool, mine.id, { approve: false, note: 'Falta README', reviewerId: w.otherId });
  assert.ok(rejected.ok);
  assert.equal(rejected.version.reviewStatus, 'rechazada');
  assert.equal(rejected.version.reviewNote, 'Falta README');
  assert.deepEqual(await reviewLibraryVersion(pool, mine.id, { approve: true, note: '', reviewerId: w.otherId }), {
    ok: false,
    reason: 'not_pending',
  });
  const second = await addLibraryVersion(pool, extension.resource.id, {
    label: '1.0.1',
    changelog: 'Con README',
    files: [{ path: 'manifest.json', content: '{}' }, { path: 'README.md', content: 'Hola' }],
    hasScripts: true,
    needsReview: true,
    userId: w.authorId,
  });
  assert.ok(second.ok);
  assert.equal(second.version.number, 2);
  const approved = await reviewLibraryVersion(pool, second.version.id, { approve: true, note: '', reviewerId: w.otherId });
  assert.ok(approved.ok);
  const afterReview = (await findLibraryResource(pool, extension.resource.id))!;
  assert.equal(afterReview.latestVersion, 2);
  assert.equal(afterReview.latestLabel, '1.0.1');
  assert.equal(afterReview.pendingVersions, 0);
  assert.equal((await listLibraryResources(pool, { search: 'Saludo' })).total, 1);

  // Las versiones públicas son solo las aprobadas; quien la publicó ve todas.
  assert.deepEqual((await listLibraryVersions(pool, extension.resource.id)).map((v) => v.number), [2]);
  assert.deepEqual((await listLibraryVersions(pool, extension.resource.id, true)).map((v) => v.number), [2, 1]);
  const latest = await getLibraryVersion(pool, extension.resource.id);
  assert.equal(latest?.number, 2);
  assert.deepEqual(latest?.files.map((f) => f.path), ['manifest.json', 'README.md']);
  assert.equal((await getLibraryVersion(pool, extension.resource.id, 1))?.reviewStatus, 'rechazada');

  // Una versión que no necesita revisión entra aprobada al momento.
  const v2 = await addLibraryVersion(pool, theme.resource.id, {
    label: '1.1.0',
    changelog: 'Más oscuro',
    files: FILES,
    hasScripts: false,
    needsReview: false,
    userId: w.authorId,
  });
  assert.ok(v2.ok);
  assert.equal((await findLibraryResource(pool, theme.resource.id))!.latestVersion, 2);

  // Datos, estado y destacados.
  const edited = await updateLibraryResource(pool, theme.resource.id, { ...META, name: 'Bosque profundo', tags: [] });
  assert.equal(edited?.name, 'Bosque profundo');
  assert.deepEqual(edited?.tags, []);
  assert.ok(await setLibraryResourceFeatured(pool, theme.resource.id, true));
  assert.ok((await listLibraryResources(pool, { featured: true })).resources.some((r) => r.id === theme.resource.id));
  assert.ok(await setLibraryResourceStatus(pool, theme.resource.id, 'retirado'));
  assert.equal((await listLibraryResources(pool, { featured: true })).resources.some((r) => r.id === theme.resource.id), false);
  assert.ok((await listLibraryResources(pool, { all: true, status: 'retirado' })).resources.some((r) => r.id === theme.resource.id));

  // Un recurso bloqueado no admite versiones nuevas.
  assert.ok(await setLibraryResourceStatus(pool, theme.resource.id, 'bloqueado'));
  const onBlocked = await addLibraryVersion(pool, theme.resource.id, {
    label: '2.0.0',
    changelog: '',
    files: FILES,
    hasScripts: false,
    needsReview: false,
    userId: w.authorId,
  });
  assert.deepEqual(onBlocked, { ok: false, reason: 'blocked' });
});

test('recursos: límite por autor', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();
  await pool.query(
    `INSERT INTO library_resources (kind, name, license, author_user_id)
     SELECT 'plantillas', 'r' || g, 'MIT', $1 FROM generate_series(1, $2) g`,
    [w.authorId, LIBRARY_LIMITS.maxResourcesPerAuthor],
  );
  const result = await createLibraryResource(
    pool,
    { ...META, kind: 'plantillas', authorUserId: w.authorId, originCommunityId: w.communityId, extensionKey: null },
    { label: '1', changelog: '', files: FILES, hasScripts: false, needsReview: false, userId: w.authorId },
  );
  assert.deepEqual(result, { ok: false, reason: 'too_many' });
});

test('instalaciones y reportes', async (t) => {
  if (skipIfNoDb(t)) return;
  const pool = temp!.pool;
  const w = await world();
  const created = await createLibraryResource(
    pool,
    { ...META, kind: 'plantillas', authorUserId: w.authorId, originCommunityId: w.communityId, extensionKey: null },
    { label: '1.0', changelog: '', files: FILES, hasScripts: false, needsReview: false, userId: w.authorId },
  );
  assert.ok(created.ok);
  const resourceId = created.resource.id;
  const environmentId = await ensureMainEnvironment(pool, w.otherCommunityId);

  await recordLibraryInstall(pool, {
    communityId: w.otherCommunityId,
    resourceId,
    versionNumber: 1,
    environmentId,
    extensionKey: null,
    fileHashes: { 'styles/main.css': 'abc' },
    userId: w.otherId,
  });
  let install = await findLibraryInstall(pool, w.otherCommunityId, resourceId);
  assert.equal(install?.versionNumber, 1);
  assert.equal(install?.versionLabel, '1.0');
  assert.equal(install?.environmentName, 'Principal');
  assert.deepEqual(install?.fileHashes, { 'styles/main.css': 'abc' });
  assert.equal((await findLibraryResource(pool, resourceId))!.installCount, 1);
  assert.equal(await countLibraryUpdates(pool, w.otherCommunityId), 0);

  // Versión nueva: aviso de actualización; al actualizar no vuelve a sumar al contador.
  await addLibraryVersion(pool, resourceId, { label: '1.1', changelog: '', files: FILES, hasScripts: false, needsReview: false, userId: w.authorId });
  assert.equal(await countLibraryUpdates(pool, w.otherCommunityId), 1);
  const listed = await listLibraryInstalls(pool, w.otherCommunityId);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.latestVersion, 2);
  assert.equal(listed[0]!.latestLabel, '1.1');
  await recordLibraryInstall(pool, {
    communityId: w.otherCommunityId,
    resourceId,
    versionNumber: 2,
    environmentId,
    extensionKey: null,
    fileHashes: {},
    userId: w.otherId,
  });
  install = await findLibraryInstall(pool, w.otherCommunityId, resourceId);
  assert.equal(install?.versionNumber, 2);
  assert.equal((await findLibraryResource(pool, resourceId))!.installCount, 1);
  assert.equal(await countLibraryUpdates(pool, w.otherCommunityId), 0);
  // Cada comunidad ve solo lo suyo.
  assert.equal((await listLibraryInstalls(pool, w.communityId)).length, 0);

  // Reportes: uno abierto por persona; cerrarlo deja reportar otra vez.
  const report = { resourceId, reporterUserId: w.otherId, communityId: w.otherCommunityId, reason: 'Copia un tema ajeno' };
  assert.deepEqual(await reportLibraryResource(pool, report), { ok: true });
  assert.deepEqual(await reportLibraryResource(pool, report), { ok: false, reason: 'duplicate' });
  assert.equal((await findLibraryResource(pool, resourceId))!.openReports, 1);
  const open = (await listLibraryReports(pool)).filter((r) => r.resourceId === resourceId);
  assert.equal(open.length, 1);
  assert.equal(open[0]!.communityName, `Biblio B ${counter}`);
  assert.ok(await closeLibraryReport(pool, open[0]!.id, w.authorId));
  assert.equal(await closeLibraryReport(pool, open[0]!.id, w.authorId), false);
  assert.deepEqual(await reportLibraryResource(pool, report), { ok: true });
  assert.deepEqual(
    await reportLibraryResource(pool, { ...report, resourceId: '00000000-0000-0000-0000-000000000000' }),
    { ok: false, reason: 'not_found' },
  );

  // Olvidar el vínculo.
  assert.ok(await deleteLibraryInstall(pool, w.otherCommunityId, resourceId));
  assert.equal(await findLibraryInstall(pool, w.otherCommunityId, resourceId), null);
});

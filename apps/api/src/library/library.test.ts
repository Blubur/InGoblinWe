import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, type TempDatabase } from '@goblins/database';
import type { Viewer } from '../forum/viewer';
import { CustomizationService } from '../customization/customization.service';
import { ExtensionsService } from '../extensions/extensions.service';
import { LibraryService } from './library.service';
import { containsScripts, diffFiles, fileHashes, lineChanges, modifiedPaths, needsReview, uniqueName } from './review';
import { catalogQuerySchema, diffQuerySchema, publishSchema } from './schemas';

loadRootEnv();

// ---------- Reglas puras ----------

test('biblioteca: qué lleva JavaScript y qué se revisa', () => {
  const css = { path: 'styles/main.css', content: 'body{}' };
  assert.equal(containsScripts([css]), false);
  assert.equal(containsScripts([{ path: 'scripts/main.js', content: '' }]), true);
  assert.equal(containsScripts([{ path: 'templates/portada.html', content: '<div><script>alert(1)</script></div>' }]), true);
  assert.equal(containsScripts([{ path: 'templates/portada.html', content: '<a href="javascript:void(0)">x</a>' }]), true);
  assert.equal(containsScripts([{ path: 'templates/portada.html', content: '<img src="a.png" onerror="x()">' }]), true);
  // Un «on» suelto en el texto o en CSS no cuenta.
  assert.equal(containsScripts([{ path: 'templates/portada.html', content: '<p>Pon una nota: on = sí</p>' }]), false);
  assert.equal(needsReview('tema', [css]), false);
  assert.equal(needsReview('plantillas', [{ path: 'scripts/a.js', content: '' }]), true);
  assert.equal(needsReview('extension', [css]), true);
});

test('biblioteca: archivos tocados después de instalar y nombres libres', () => {
  const installed = fileHashes([
    { path: 'styles/main.css', content: 'a{}' },
    { path: 'templates/Portada.html', content: '<h1></h1>' },
    { path: 'config/theme.json', content: '{}' },
  ]);
  const current = [
    { path: 'styles/main.css', content: 'a{color:red}' },
    { path: 'templates/portada.html', content: '<h1></h1>' },
    { path: 'styles/propio.css', content: 'b{}' },
  ];
  // El borrado (config/theme.json) y el propio (styles/propio.css) no cuentan.
  assert.deepEqual(modifiedPaths(installed, current), ['styles/main.css']);
  assert.equal(uniqueName('Bosque', ['Principal']), 'Bosque');
  assert.equal(uniqueName('Bosque', ['bosque', 'Bosque (2)']), 'Bosque (3)');
  assert.equal(uniqueName('x'.repeat(70), []).length, 60);
});

test('biblioteca: datos al publicar', () => {
  const ok = publishSchema.safeParse({
    name: ' Bosque ',
    tags: ['Verde', 'verde', 'Rol de mesa'],
    license: 'CC BY 4.0',
    previewUrls: ['https://i.example.com/a.png'],
    source: { kind: 'tema' },
  });
  assert.ok(ok.success);
  assert.equal(ok.data.name, 'Bosque');
  assert.deepEqual(ok.data.tags, ['verde', 'rol de mesa']);
  assert.equal(ok.data.changelog, '');
  assert.equal(publishSchema.safeParse({ name: 'a', license: 'Propietaria', source: { kind: 'tema' } }).success, false);
  assert.equal(publishSchema.safeParse({ name: 'a', license: 'MIT', previewUrls: ['http://x.com/a.png'], source: { kind: 'tema' } }).success, false);
  assert.equal(publishSchema.safeParse({ name: 'a', license: 'MIT', source: { kind: 'plantillas', paths: [] } }).success, false);
  assert.equal(publishSchema.safeParse({ name: 'a', license: 'MIT', source: { kind: 'extension', extensionKey: 'Mal' } }).success, false);
  const query = catalogQuerySchema.parse({ destacados: '1' });
  assert.equal(query.destacados, true);
  assert.equal(query.pagina, 1);
});

test('biblioteca: diferencias entre versiones', () => {
  assert.deepEqual(lineChanges('a\nb\nc', 'a\nc\nd\ne'), { added: 2, removed: 1 });
  assert.deepEqual(lineChanges('a\r\nb', 'a\nb'), { added: 0, removed: 0 });
  assert.deepEqual(lineChanges('', 'x'), { added: 1, removed: 0 });
  const result = diffFiles(
    [
      { path: 'styles/main.css', content: 'a{}\nb{}' },
      { path: 'templates/Portada.html', content: '<h1></h1>' },
      { path: 'config/theme.json', content: '{}' },
    ],
    [
      { path: 'styles/main.css', content: 'a{}\nb{color:red}' },
      { path: 'templates/portada.html', content: '<h1></h1>' },
      { path: 'scripts/main.js', content: 'x()' },
    ],
  );
  assert.equal(result.unchanged, 1);
  assert.deepEqual(
    result.files.map((f) => [f.path, f.status, f.added, f.removed]),
    [
      ['config/theme.json', 'borrado', 0, 1],
      ['scripts/main.js', 'nuevo', 1, 0],
      ['styles/main.css', 'cambiado', 1, 1],
    ],
  );
  assert.equal(result.files[0]!.after, null);
  assert.equal(result.files[1]!.before, null);
  assert.equal(diffQuerySchema.safeParse({ desde: '2', hasta: '2' }).success, false);
  assert.deepEqual(diffQuerySchema.parse({ hasta: '3' }), { hasta: 3 });
});

// ---------- Contra PostgreSQL ----------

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

async function community(label: string): Promise<{ admin: Viewer; member: Viewer }> {
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `lib-${label}-${n}`, name: `Lib ${label} ${n}`, host: `lib-${label}-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (role: string, isAdmin: boolean): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(`INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [
      `${role}-${label}-${n}@example.com`,
      `${role} ${label} ${n}`,
    ]);
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  return { admin: await viewer('admin', true), member: await viewer('miembro', false) };
}

function services() {
  const pool = temp!.pool;
  const customization = new CustomizationService(pool);
  const extensions = new ExtensionsService(pool);
  return { customization, extensions, library: new LibraryService(pool, customization, extensions) };
}

const META = { name: 'Bosque', summary: 'Verde', description: '', tags: ['verde'], license: 'CC BY 4.0' as const, previewUrls: [] };

test('biblioteca: publicar un tema, instalarlo en otra comunidad y actualizarlo', async (t) => {
  if (skipIfNoDb(t)) return;
  const { customization, library } = services();
  const a = await community('a');
  const b = await community('b');

  await customization.importFiles(a.admin, [
    { path: 'styles/main.css', content: 'body { color: green; }' },
    { path: 'templates/portada.html', content: '<h1>{{ comunidad.nombre }}</h1>' },
  ]);

  // Sin permiso de personalización ni de extensiones no se entra.
  await assert.rejects(library.catalog(a.member, { pagina: 1 }), ForbiddenException);
  await assert.rejects(library.publish(a.member, { ...META, source: { kind: 'tema' }, changelog: '' }), ForbiddenException);

  const published = await library.publish(a.admin, { ...META, source: { kind: 'tema' }, changelog: 'Primera', label: '1.0' });
  assert.equal(published.version.reviewStatus, 'aprobada');
  assert.ok(published.version.fileCount >= 2);
  const id = published.resource.id;

  // La otra comunidad lo ve y lo instala en un tema nuevo con su nombre.
  const catalog = await library.catalog(b.admin, { buscar: 'Bosque', pagina: 1 });
  assert.ok(catalog.resources.some((r) => r.id === id && r.installedVersion === null && !r.mine));
  const detail = await library.detail(b.admin, id);
  assert.ok(detail.canInstall);
  assert.ok(detail.paths.includes('styles/main.css'));
  const installed = await library.install(b.admin, id, {});
  assert.ok(installed.environmentId);
  assert.equal(installed.install.environmentName, 'Bosque');
  assert.equal(installed.install.versionNumber, 1);
  const copied = await customization.exportAll(b.admin, installed.environmentId!);
  assert.equal(copied.files.find((f) => f.path === 'styles/main.css')?.content, 'body { color: green; }');
  await assert.rejects(library.install(b.admin, id, {}), ConflictException);

  // Solo su autor lo cambia.
  await assert.rejects(library.updateMeta(b.admin, id, { ...META, name: 'Mío' }), ForbiddenException);
  await assert.rejects(library.addVersion(b.admin, id, { source: { kind: 'tema' }, changelog: '' }), ForbiddenException);
  await assert.rejects(library.addVersion(a.admin, id, { source: { kind: 'extension', extensionKey: 'saludo' }, changelog: '' }), BadRequestException);

  // Versión 2: la otra comunidad recibe el aviso y ve qué tocó ella misma.
  await customization.importFiles(a.admin, [{ path: 'styles/main.css', content: 'body { color: darkgreen; }' }]);
  const v2 = await library.addVersion(a.admin, id, { source: { kind: 'tema' }, changelog: 'Más oscuro' });
  assert.equal(v2.label, '2.0');
  assert.equal(v2.reviewStatus, 'aprobada');
  assert.ok((await library.installed(b.admin)).find((i) => i.resourceId === id)?.hasUpdate);

  // Qué cambió de la 1 a la 2 (sin decir nada, la última frente a la anterior).
  const diff = await library.diff(b.admin, id, {});
  assert.deepEqual(diff.from, { number: 1, label: '1.0' });
  assert.deepEqual(diff.to, { number: 2, label: '2.0' });
  assert.deepEqual(diff.files.map((f) => [f.path, f.status]), [['styles/main.css', 'cambiado']]);
  assert.equal(diff.files[0]!.before, 'body { color: green; }');
  assert.ok(diff.unchanged >= 1);
  assert.equal((await library.diff(b.admin, id, { hasta: 1 })).from, null);
  await assert.rejects(library.diff(b.admin, id, { desde: 1, hasta: 9 }), NotFoundException);

  await customization.importFiles(b.admin, [{ path: 'templates/portada.html', content: '<h1>Lo cambié</h1>' }], installed.environmentId!);
  const check = await library.updateCheck(b.admin, id);
  assert.deepEqual(check.from, { number: 1, label: '1.0' });
  assert.deepEqual(check.to, { number: 2, label: '2.0' });
  assert.deepEqual(check.changes.map((c) => c.changelog), ['Más oscuro']);
  assert.deepEqual(check.modified, ['templates/portada.html']);
  assert.equal(check.target, 'Bosque');

  const updated = await library.update(b.admin, id);
  assert.equal(updated.install.versionNumber, 2);
  assert.equal(updated.environmentId, installed.environmentId);
  const after = await customization.exportAll(b.admin, installed.environmentId!);
  assert.equal(after.files.find((f) => f.path === 'styles/main.css')?.content, 'body { color: darkgreen; }');
  await assert.rejects(library.update(b.admin, id), BadRequestException);

  // Retirado: no sale ni se puede instalar, pero su autor lo sigue viendo.
  await library.setStatus(a.admin, id, 'retirado');
  assert.equal((await library.catalog(b.admin, { buscar: 'Bosque', pagina: 1 })).resources.some((r) => r.id === id), false);
  await assert.rejects(library.detail(b.admin, id), NotFoundException);
  assert.ok((await library.mine(a.admin)).some((r) => r.id === id));

  // Olvidar el vínculo deja la copia.
  await library.forget(b.admin, id);
  assert.equal((await library.installed(b.admin)).length, 0);
});

test('biblioteca: plantillas sueltas al tema principal y reportes', async (t) => {
  if (skipIfNoDb(t)) return;
  const { customization, library } = services();
  const a = await community('pa');
  const b = await community('pb');
  await customization.importFiles(a.admin, [
    { path: 'styles/tarjetas.css', content: '.card{}' },
    { path: 'styles/otra.css', content: '.otra{}' },
  ]);
  await assert.rejects(
    library.publish(a.admin, { ...META, name: 'Tarjetas', source: { kind: 'plantillas', paths: ['styles/nada.css'] }, changelog: '' }),
    BadRequestException,
  );
  const published = await library.publish(a.admin, { ...META, name: 'Tarjetas', source: { kind: 'plantillas', paths: ['styles/tarjetas.css'] }, changelog: '' });
  const id = published.resource.id;
  assert.equal(published.version.fileCount, 1);

  const installed = await library.install(b.admin, id, {});
  assert.equal(installed.install.environmentName, 'Principal');
  assert.equal(installed.files?.created, 1);
  const files = await customization.exportAll(b.admin);
  assert.ok(files.files.some((f) => f.path === 'styles/tarjetas.css'));
  assert.equal(files.files.some((f) => f.path === 'styles/otra.css'), false);

  const download = await library.download(b.admin, id);
  assert.equal(download.format, 'goblins-customization');
  assert.deepEqual(download.files, [{ path: 'styles/tarjetas.css', content: '.card{}' }]);

  await library.report(b.admin, id, 'Es una copia');
  await assert.rejects(library.report(b.admin, id, 'Otra vez'), ConflictException);
  const reports = await library.ownerReports('abierto');
  const report = reports.find((r) => r.resourceId === id);
  assert.ok(report);
  await library.ownerCloseReport(report.id, b.admin.userId);
  await assert.rejects(library.ownerCloseReport(report.id, b.admin.userId), NotFoundException);
});

test('biblioteca: una extensión espera revisión, se instala desactivada y se actualiza', async (t) => {
  if (skipIfNoDb(t)) return;
  const { extensions, library } = services();
  const a = await community('ea');
  const b = await community('eb');
  const manifest = (version: string, permisos: string[]) => ({
    id: 'saludo',
    nombre: 'Saludo',
    version,
    permisos,
    zonas: [{ nombre: 'saludo' }],
  });
  const pkg = (version: string, permisos: string[], files: { path: string; content: string }[] = []) => ({
    format: 'goblins-extension',
    version: 1,
    files: [{ path: 'manifest.json', content: JSON.stringify(manifest(version, permisos)) }, { path: 'scripts/main.js', content: 'goblins.zona("saludo","hola")' }, ...files],
  });
  await extensions.install(a.admin, pkg('1.0.0', ['pagina.zonas']), false);

  const published = await library.publish(a.admin, { ...META, name: 'Saludo', source: { kind: 'extension', extensionKey: 'saludo' }, changelog: '' });
  const id = published.resource.id;
  assert.equal(published.version.reviewStatus, 'pendiente');
  assert.equal(published.version.label, '1.0.0');
  assert.equal(published.resource.extensionKey, 'saludo');

  // Pendiente: los demás no la ven; su autor sí.
  await assert.rejects(library.detail(b.admin, id), NotFoundException);
  assert.equal((await library.detail(a.admin, id)).canInstall, false);
  // La misma versión del manifiesto no vale como versión nueva.
  await assert.rejects(library.addVersion(a.admin, id, { source: { kind: 'extension', extensionKey: 'saludo' }, changelog: '' }), BadRequestException);

  const pending = (await library.ownerPending()).find((v) => v.resourceId === id);
  assert.ok(pending);
  assert.ok(pending.paths.includes('scripts/main.js'));
  const forReview = await library.ownerVersion(pending.id);
  assert.ok(forReview.version.files.some((f) => f.path === 'manifest.json'));
  await library.ownerReview(pending.id, { approve: true, note: '' }, a.admin.userId);
  await assert.rejects(library.ownerReview(pending.id, { approve: true, note: '' }, a.admin.userId), ConflictException);

  const installed = await library.install(b.admin, id, {});
  assert.equal(installed.install.extensionKey, 'saludo');
  const [ext] = (await extensions.list(b.admin)).extensions;
  assert.equal(ext?.key, 'saludo');
  assert.equal(ext?.enabled, false);
  await extensions.update(b.admin, 'saludo', { enabled: true });

  // 1.1.0 pide un permiso más: al actualizar, la que estaba activa se desactiva para revisarla.
  await extensions.install(a.admin, pkg('1.1.0', ['pagina.zonas', 'pagina.estilos'], [{ path: 'styles/a.css', content: '.x{}' }]), true);
  const v2 = await library.addVersion(a.admin, id, { source: { kind: 'extension', extensionKey: 'saludo' }, changelog: 'Con estilos' });
  assert.equal(v2.label, '1.1.0');
  await assert.rejects(library.update(b.admin, id), BadRequestException); // aún sin aprobar
  // La revisión de la 1.1.0 muestra solo lo que cambia respecto a la 1.0.0; el resto no ve la pendiente.
  const reviewDiff = await library.ownerVersionDiff(v2.id);
  assert.deepEqual(reviewDiff.from, { number: 1, label: '1.0.0' });
  assert.deepEqual(reviewDiff.files.map((f) => [f.path, f.status]), [['manifest.json', 'cambiado'], ['styles/a.css', 'nuevo']]);
  await assert.rejects(library.diff(b.admin, id, { hasta: 2 }), NotFoundException);
  assert.deepEqual((await library.diff(a.admin, id, {})).to, { number: 2, label: '1.1.0' });
  await library.ownerReview(v2.id, { approve: true, note: '' }, a.admin.userId);
  const check = await library.updateCheck(b.admin, id);
  assert.deepEqual(check.newPermissions, ['pagina.estilos']);
  assert.deepEqual(check.modified, []);
  const updated = await library.update(b.admin, id);
  assert.deepEqual(updated.disabledForReview, ['pagina.estilos']);
  assert.equal(updated.install.versionNumber, 2);

  // Su autora recibe un aviso en la comunidad desde la que publicó cada vez que se revisa.
  const notices = await temp!.pool.query<{ details: string }>(
    `SELECT details FROM notifications WHERE community_id = $1 AND user_id = $2 AND kind = 'library' ORDER BY created_at`,
    [a.admin.communityId, a.admin.userId],
  );
  assert.equal(notices.rows.length, 2);
  assert.match(notices.rows[0]!.details, /aprobado.*1\.0\.0.*«Saludo»/);

  // Bloqueada por la plataforma: su autor no puede volver a activarla.
  await library.ownerSetStatus(id, 'bloqueado', a.admin.userId);
  await assert.rejects(library.setStatus(a.admin, id, 'activo'), ForbiddenException);
  const featured = await library.ownerSetFeatured(id, true, a.admin.userId);
  assert.equal(featured.featured, true);
});

test('biblioteca: paquetes de iconos', async (t) => {
  if (skipIfNoDb(t)) return;
  const { customization, library } = services();
  const a = await community('ia');
  const b = await community('ib');
  const svg = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  await assert.rejects(library.publish(a.admin, { ...META, name: 'Runas', source: { kind: 'iconos' }, changelog: '' }), BadRequestException);
  await customization.importFiles(a.admin, [
    { path: 'icons/runa.svg', content: svg('M0 0h24v24H0z') },
    { path: 'icons/dado.svg', content: svg('M2 2h20v20H2z') },
    { path: 'styles/main.css', content: 'a{}' },
  ]);
  // Sin rutas: todos los de icons/ y nada más.
  const all = await library.publish(a.admin, { ...META, name: 'Runas', source: { kind: 'iconos' }, changelog: '' });
  assert.equal(all.version.fileCount, 2);
  assert.equal(all.version.reviewStatus, 'aprobada');
  // Con rutas: solo esas, y tienen que ser iconos.
  await assert.rejects(
    library.publish(a.admin, { ...META, name: 'Mal', source: { kind: 'iconos', paths: ['styles/main.css'] }, changelog: '' }),
    BadRequestException,
  );
  const one = await library.publish(a.admin, { ...META, name: 'Solo runa', source: { kind: 'iconos', paths: ['icons/runa.svg'] }, changelog: '' });
  assert.equal(one.version.fileCount, 1);

  const installed = await library.install(b.admin, all.resource.id, {});
  assert.equal(installed.install.environmentName, 'Principal');
  const files = (await customization.exportAll(b.admin)).files.map((f) => f.path).sort();
  assert.deepEqual(files.filter((path) => path.startsWith('icons/')), ['icons/dado.svg', 'icons/runa.svg']);
  assert.equal(files.includes('styles/main.css'), false);
});

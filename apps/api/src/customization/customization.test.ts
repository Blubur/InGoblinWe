import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, type TempDatabase } from '@goblins/database';
import type { AuthContext, AuthRequest } from '../auth/auth';
import type { Tenant } from '../tenant/tenant';
import type { Viewer } from '../forum/viewer';
import { ForumService } from '../forum/forum.service';
import { CustomizationController } from './customization.controller';
import { checkContent, CustomizationService } from './customization.service';
import { DEFAULT_FILES } from './defaults';
import { ORIGINAL_PATHS, PAGE_TEMPLATE_DEFAULTS } from './page-templates';
import { createFileSchema, importSchema } from './schemas';

loadRootEnv();

test('personalización, esquemas: rutas con mensajes claros', () => {
  assert.equal(createFileSchema.safeParse({ path: 'styles/a.css' }).success, true);
  const bad = createFileSchema.safeParse({ path: '../etc/passwd' });
  assert.equal(bad.success, false);
  assert.match(bad.error!.issues[0]!.message, /Ruta no válida/);
  assert.equal(importSchema.safeParse({ files: [] }).success, false);
  assert.equal(importSchema.safeParse({ files: [{ path: 'config/a.json', content: '{}' }] }).success, true);
});

test('personalización: los .json no válidos se avisan con su línea', () => {
  assert.deepEqual(checkContent('config/a.json', '{"a": 1}'), []);
  assert.deepEqual(checkContent('styles/a.css', '{{{'), []);
  const problems = checkContent('config/a.json', '{\n  "a": 1,\n}');
  assert.equal(problems.length, 1);
  assert.match(problems[0]!.message, /JSON no válido/);
});

const COMMUNITY_ID = randomUUID();
const community: Tenant = { kind: 'community', community: { id: COMMUNITY_ID, slug: 'foro', name: 'Foro', status: 'active' } };
const auth = (role: AuthContext['role']): AuthContext => ({
  userId: `user-${role}`,
  email: `${role}@example.com`,
  displayName: role,
  avatarUrl: '',
  role,
  canCreateCommunities: false,
  csrfToken: 'x',
});
const requestOf = (tenant: Tenant | undefined, a?: AuthContext) => ({ tenant, auth: a }) as unknown as AuthRequest;

test('personalización, controlador: solo dentro de una comunidad, con sesión; la comunidad sale del host', async () => {
  const calls: unknown[][] = [];
  const service = new Proxy({}, { get: () => async (...args: unknown[]) => (calls.push(args), {}) }) as unknown as CustomizationService;
  const c = new CustomizationController(service);
  const id = randomUUID();
  const ops: ((r: AuthRequest) => Promise<unknown>)[] = [
    (r) => c.list(r, undefined),
    (r) => c.create(r, { path: 'styles/a.css' }, undefined),
    (r) => c.exportAll(r, undefined),
    (r) => c.importFiles(r, { files: [{ path: 'styles/a.css', content: '' }] }, undefined),
    (r) => c.environments(r),
    (r) => c.createEnvironment(r, { name: 'Navidad' }),
    (r) => c.renameEnvironment(r, id, { name: 'Navidad 2' }),
    (r) => c.deleteEnvironment(r, id),
    (r) => c.get(r, id),
    (r) => c.save(r, id, { content: 'x' }),
    (r) => c.move(r, id, { path: 'styles/b.css' }),
    (r) => c.duplicate(r, id, { path: 'styles/b.css' }),
    (r) => c.remove(r, id),
    (r) => c.versions(r, id),
    (r) => c.version(r, id, '1'),
    (r) => c.restore(r, id, '1'),
    (r) => c.resetToOriginal(r, id),
    (r) => c.published(r),
    (r) => c.context(r),
    (r) => c.page(r, 'normas', undefined, undefined),
    (r) => c.preview(r, undefined),
    (r) => c.publish(r, undefined),
    (r) => c.unpublish(r),
    (r) => c.publications(r),
    (r) => c.activate(r, id),
  ];
  for (const op of ops) {
    await assert.rejects(op(requestOf({ kind: 'platform' }, auth('owner'))), ForbiddenException);
    await assert.rejects(op(requestOf(community)), UnauthorizedException);
  }
  assert.equal(calls.length, 0);
  for (const op of ops) await op(requestOf(community, auth('admin')));
  assert.equal(calls.length, ops.length);
  for (const args of calls) assert.deepEqual(args[0], { communityId: COMMUNITY_ID, userId: 'user-admin', isAdmin: true });
  await assert.rejects(c.create(requestOf(community, auth('admin')), { path: 'x/a.css' }, undefined), BadRequestException);
  await assert.rejects(c.list(requestOf(community, auth('admin')), 'no-es-un-entorno'), BadRequestException);
  await assert.rejects(c.createEnvironment(requestOf(community, auth('admin')), { name: '  ' }), BadRequestException);
  await assert.rejects(c.version(requestOf(community, auth('admin')), id, '0'), BadRequestException);
});

test('personalización, controlador: lo público (login y registro) va sin sesión, solo en una comunidad', async () => {
  const calls: unknown[][] = [];
  const service = new Proxy({}, { get: () => async (...args: unknown[]) => (calls.push(args), null) }) as unknown as CustomizationService;
  const c = new CustomizationController(service);
  await assert.rejects(c.publicSite(requestOf({ kind: 'platform' })), ForbiddenException);
  assert.deepEqual(await c.publicSite(requestOf(community)), { site: null });
  assert.deepEqual(calls, [[COMMUNITY_ID]]);
});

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

async function forumWorld(pool: TempDatabase['pool']) {
  return new ForumService(pool);
}

async function world() {
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `cust-${n}`, name: `Cust ${n}`, host: `cust-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (label: string, isAdmin: boolean): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
      [`${label}${n}@example.com`, `${label}${n}`],
    );
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  return {
    service: new CustomizationService(pool, await forumWorld(pool)),
    admin: await viewer('admin', true),
    member: await viewer('miembro', false),
    communityId,
    pool,
  };
}

test('personalización, servicio: estructura inicial, guardar, conflicto, historial y restaurar', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();

  await assert.rejects(service.list(member), ForbiddenException);
  const listing = await service.list(admin);
  const expected = [...DEFAULT_FILES.map((f) => f.path), ...ORIGINAL_PATHS].sort();
  assert.deepEqual(listing.files.map((f) => f.path).sort(), expected);
  assert.equal(listing.usage.files, expected.length);
  assert.deepEqual(listing.originals, ORIGINAL_PATHS);
  // La segunda vez no duplica nada.
  assert.equal((await service.list(admin)).files.length, expected.length);

  // Plantillas de página: se editan, vuelven a la original y, si se borran, reaparecen.
  const portada = listing.files.find((f) => f.path === 'templates/portada.html')!;
  await service.save(admin, portada.id, { content: '<p>mía</p>' });
  const back = await service.resetToOriginal(admin, portada.id);
  assert.equal(back.content, PAGE_TEMPLATE_DEFAULTS.portada);
  await service.remove(admin, portada.id);
  assert.ok((await service.list(admin)).files.some((f) => f.path === 'templates/portada.html'));
  const css = listing.files.find((f) => f.path === 'styles/custom.css')!;
  await assert.rejects(service.resetToOriginal(admin, css.id), BadRequestException);

  const theme = listing.files.find((f) => f.path === 'config/theme.json')!;
  const broken = await service.save(admin, theme.id, { content: '{ "library": ', baseVersion: 1 });
  assert.equal(broken.version, 2);
  assert.equal(broken.problems.length, 1, 'se guarda, pero avisa');
  await assert.rejects(service.save(admin, theme.id, { content: '{}', baseVersion: 1 }), ConflictException);
  const fixed = await service.save(admin, theme.id, { content: '{ "library": "bulma" }', baseVersion: 2 });
  assert.deepEqual(fixed.problems, []);

  assert.deepEqual((await service.versions(admin, theme.id)).map((v) => v.version), [3, 2, 1]);
  const restored = await service.restore(admin, theme.id, 1);
  assert.equal(restored.version, 4);
  assert.match(restored.content, /ninguna/);
  assert.equal((await service.versions(admin, theme.id))[0]!.note, 'Restaurada desde la versión 1');
  await assert.rejects(service.version(admin, theme.id, 99), NotFoundException);

  const copy = await service.duplicate(admin, theme.id, 'config/copia.json');
  assert.equal(copy.content, restored.content);
  await assert.rejects(service.duplicate(admin, theme.id, 'config/copia.json'), ConflictException);
  const moved = await service.move(admin, copy.id, 'config/otra/copia.json');
  assert.equal(moved.path, 'config/otra/copia.json');
  await service.remove(admin, copy.id);
  await assert.rejects(service.get(admin, copy.id), NotFoundException);
  await assert.rejects(service.save(member, theme.id, { content: '{}' }), ForbiddenException);
});

test('personalización, servicio: exportar e importar sin borrar nada; aislado por comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const one = await world();
  const two = await world();
  await one.service.list(one.admin);
  await two.service.list(two.admin);

  const exported = await one.service.exportAll(one.admin);
  assert.equal(exported.format, 'goblins-customization');
  assert.equal(exported.files.length, DEFAULT_FILES.length + ORIGINAL_PATHS.length);

  const files = exported.files.map((f) => (f.path === 'styles/custom.css' ? { ...f, content: 'body{color:red}' } : f));
  files.push({ path: 'pages/nueva.md', content: '# Hola' });
  const report = await two.service.importFiles(two.admin, files);
  assert.deepEqual(report, { created: 1, updated: 1, unchanged: DEFAULT_FILES.length + ORIGINAL_PATHS.length - 1, errors: [] });
  assert.equal((await two.service.list(two.admin)).files.length, DEFAULT_FILES.length + ORIGINAL_PATHS.length + 1);
  assert.equal((await one.service.list(one.admin)).files.length, DEFAULT_FILES.length + ORIGINAL_PATHS.length, 'la otra comunidad no cambia');

  // Un id de otra comunidad no existe para esta.
  const foreign = (await one.service.list(one.admin)).files[0]!;
  await assert.rejects(two.service.get(two.admin, foreign.id), NotFoundException);
  await assert.rejects(two.service.remove(two.admin, foreign.id), NotFoundException);
});

test('personalización, servicio: vista previa, publicar, lo ve cualquier miembro, volver atrás y quitar', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();
  const files = (await service.list(admin)).files;
  const byPath = (path: string) => files.find((f) => f.path === path)!;
  // Sin SCSS (aquí puede no haber Dart Sass): CSS normal, JS y librería.
  await service.save(admin, byPath('styles/main.scss').id, { content: '' });
  await service.save(admin, byPath('styles/custom.css').id, { content: '.page-title { color: red; }' });
  await service.save(admin, byPath('scripts/custom.js').id, { content: 'console.log("hola")' });
  await service.save(admin, byPath('config/theme.json').id, { content: '{ "library": "pico" }' });

  assert.equal(await service.published(member), null);
  await assert.rejects(service.preview(member), ForbiddenException);
  await assert.rejects(service.publish(member), ForbiddenException);

  const preview = await service.preview(admin);
  assert.ok(preview.ok);
  assert.equal(preview.site.id, null);
  assert.equal(await service.published(member), null, 'la vista previa no publica');

  const published = await service.publish(admin);
  assert.ok(published.ok);
  const seen = await service.published(member);
  assert.equal(seen?.library, 'pico');
  assert.match(seen!.css, /color: red/);
  assert.deepEqual(seen!.scripts, [{ path: 'scripts/custom.js', code: 'console.log("hola")' }]);

  // Con errores no se publica y sigue lo anterior.
  await service.save(admin, byPath('config/theme.json').id, { content: '{ "library": "nada" }' });
  const failed = await service.publish(admin);
  assert.equal(failed.ok, false);
  assert.equal((await service.published(member))?.id, seen!.id);

  await service.save(admin, byPath('config/theme.json').id, { content: '{ "library": "bootstrap" }' });
  const second = await service.publish(admin);
  assert.ok(second.ok);
  assert.equal((await service.published(member))?.library, 'bootstrap');
  const history = await service.publications(admin);
  assert.equal(history.length, 2);
  await service.activate(admin, seen!.id!);
  assert.equal((await service.published(member))?.library, 'pico');
  await assert.rejects(service.activate(admin, randomUUID()), NotFoundException);

  await service.unpublish(admin);
  assert.equal(await service.published(member), null);
});

test('personalización, servicio: zonas y páginas propias se publican con lo demás', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();
  const files = (await service.list(admin)).files;
  const byPath = (path: string) => files.find((f) => f.path === path)!;
  await service.save(admin, byPath('styles/main.scss').id, { content: '' });
  await service.save(admin, byPath('templates/header.html').id, { content: '<div class="aviso">Bienvenidos</div>' });

  // Vista previa: el administrador ve la página sin publicar; los miembros no.
  assert.equal((await service.page(admin, 'normas', true)).title, 'Normas de la comunidad');
  await assert.rejects(service.page(member, 'normas', true), ForbiddenException);
  await assert.rejects(service.page(member, 'normas', false), NotFoundException);

  const published = await service.publish(admin);
  assert.ok(published.ok);
  const site = await service.published(member);
  assert.equal(site!.zones.header, '<div class="aviso">Bienvenidos</div>');
  assert.ok(site!.zones.portada?.includes('categoria.nombre'), 'las plantillas de página se publican con las zonas');
  assert.deepEqual(site!.pages, { normas: 'Normas de la comunidad' });
  const page = await service.page(member, 'Normas', false);
  assert.match(page.html, /<h2>Normas de la comunidad<\/h2>/);
  await assert.rejects(service.page(member, 'otra', false), NotFoundException);
});

test('plantillas, contexto: comunidad, usuario, foros y últimos temas según quien mira', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member, communityId, pool } = await world();
  const { createCategory, createForum, createTopic, setAccess } = await import('@goblins/database');
  const category = await createCategory(pool, communityId, { name: 'Salón' });
  const general = await createForum(pool, communityId, { categoryId: category.id, name: 'General', description: 'Charla' });
  const staff = await createForum(pool, communityId, { categoryId: category.id, name: 'Staff' });
  assert.ok(general.ok && staff.ok);
  await setAccess(pool, communityId, { kind: 'forum', id: staff.forum.id }, { access: 'private', visibility: 'secret' });
  assert.ok((await createTopic(pool, communityId, { forumId: general.forum.id, authorId: member.userId, title: 'Hola', body: 'x' })).ok);
  assert.ok((await createTopic(pool, communityId, { forumId: staff.forum.id, authorId: admin.userId, title: 'Secreto', body: 'x' })).ok);

  const info = { communityName: 'La Taberna', user: { id: member.userId, displayName: 'Ana', avatarUrl: '' } };
  const forMember = await service.context(member, info);
  assert.equal(forMember.comunidad.nombre, 'La Taberna');
  assert.deepEqual([forMember.usuario.nombre, forMember.usuario.es_admin], ['Ana', false]);
  assert.deepEqual(forMember.foros.map((f) => f.nombre), ['General']);
  assert.deepEqual(forMember.categorias[0]!.foros.map((f) => f.nombre), ['General']);
  assert.deepEqual(forMember.ultimos_temas.map((x) => x.titulo), ['Hola'], 'el tema secreto no aparece');
  assert.equal(forMember.ultimos_temas[0]!.url.startsWith('/topics/'), true);
  assert.deepEqual(forMember.estadisticas, { miembros: 2, foros: 1, temas: 1 });

  const forAdmin = await service.context(admin, { ...info, user: { ...info.user, id: admin.userId } });
  assert.deepEqual(forAdmin.ultimos_temas.map((x) => x.titulo).sort(), ['Hola', 'Secreto']);
  assert.equal(forAdmin.usuario.es_admin, true);
});

test('personalización, entornos: copiar, editar aparte, publicar desde uno y borrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();
  const main = await service.list(admin);
  assert.equal(main.environment.isMain, true);
  await assert.rejects(service.environments(member), ForbiddenException);

  const navidad = await service.createEnvironment(admin, { name: 'Navidad' });
  assert.equal(navidad.files, main.files.length);
  await assert.rejects(service.createEnvironment(admin, { name: 'navidad' }), ConflictException);

  // Se edita en Navidad sin tocar el principal.
  const css = (await service.list(admin, navidad.id)).files.find((f) => f.path === 'styles/custom.css')!;
  await service.save(admin, css.id, { content: '.navidad{}' });
  const mainCss = main.files.find((f) => f.path === 'styles/custom.css')!;
  assert.notEqual((await service.get(admin, mainCss.id)).content, '.navidad{}');
  // La misma ruta puede existir en los dos entornos; un archivo nuevo va al entorno pedido.
  await service.create(admin, { path: 'styles/solo-navidad.css', content: '.x{}' }, navidad.id);
  assert.ok(!(await service.list(admin)).files.some((f) => f.path === 'styles/solo-navidad.css'));

  const published = await service.publish(admin, navidad.id);
  assert.ok(published.ok && published.site.css.includes('.navidad{}'));
  const [latest] = await service.publications(admin);
  assert.equal(latest!.environmentName, 'Navidad');

  await assert.rejects(service.deleteEnvironment(admin, main.environment.id), BadRequestException);
  await service.renameEnvironment(admin, navidad.id, 'Invierno');
  await service.deleteEnvironment(admin, navidad.id);
  assert.equal((await service.environments(admin)).length, 1);
  await assert.rejects(service.list(admin, navidad.id), NotFoundException);
  // Lo publicado sigue en el foro aunque el entorno ya no exista.
  const site = await service.published(admin);
  assert.ok(site?.css.includes('.navidad{}'));
});

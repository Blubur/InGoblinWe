import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, setRule, type TempDatabase } from '@goblins/database';
import type { Viewer } from '../forum/viewer';
import { ExtensionsService } from './extensions.service';
import { applySettings, compareVersions, mergeSettings, newPermissions, ownsZone, pageZone, parsePackage, type SettingDefinition } from './manifest';

loadRootEnv();

const manifest = (extra: Record<string, unknown> = {}) => ({
  id: 'saludo',
  nombre: 'Saludo',
  version: '1.0.0',
  permisos: ['pagina.zonas'],
  ajustes: [{ clave: 'mensaje', etiqueta: 'Mensaje', tipo: 'texto', defecto: 'Hola' }],
  zonas: [{ nombre: 'saludo', descripcion: 'Donde sale el saludo' }],
  ...extra,
});

const pkg = (m: Record<string, unknown> = manifest(), files: { path: string; content: string }[] = []) => ({
  format: 'goblins-extension',
  version: 1,
  files: [{ path: 'manifest.json', content: JSON.stringify(m) }, { path: 'scripts/main.js', content: 'goblins.zona("saludo", "hola")' }, ...files],
});

test('extensiones: un paquete correcto se lee con sus valores por defecto', () => {
  const result = parsePackage(pkg());
  assert.ok(result.ok);
  assert.equal(result.extension.manifest.id, 'saludo');
  assert.equal(result.extension.manifest.descripcion, '');
  assert.deepEqual(result.extension.files.map((f) => f.path), ['manifest.json', 'scripts/main.js']);
});

test('extensiones: paquetes no válidos explican qué falla', () => {
  const problems = (input: unknown) => {
    const result = parsePackage(input);
    assert.equal(result.ok, false);
    return (result as { problems: string[] }).problems.join(' | ');
  };
  assert.match(problems({ format: 'otra', version: 1, files: [] }), /goblins-extension/);
  assert.match(problems({ format: 'goblins-extension', version: 1, files: [{ path: 'scripts/a.js', content: '' }] }), /Falta manifest\.json/);
  assert.match(problems(pkg(manifest(), [{ path: '../x.js', content: '' }])), /ruta no válida/);
  assert.match(problems(pkg(manifest({ id: 'Mal-Id' }))), /id:/);
  assert.match(problems(pkg(manifest({ permisos: ['todo'] }))), /permiso desconocido/);
  assert.match(problems(pkg(manifest({ zonas: [{ nombre: 'otra' }] }))), /debe empezar por el id/);
  assert.match(problems(pkg(manifest(), [{ path: 'styles/a.css', content: 'a{}' }])), /pagina\.estilos/);
  assert.match(problems(pkg(manifest({ permisos: [] }))), /pagina\.zonas/);
  assert.match(problems(pkg(manifest({ ajustes: [{ clave: 'c', etiqueta: 'C', tipo: 'opcion' }] }))), /necesita opciones/);
  assert.match(problems(pkg(manifest({ ajustes: [{ clave: 'n', etiqueta: 'N', tipo: 'numero', defecto: 'x' }] }))), /por defecto/);
  assert.match(problems(pkg(manifest({ campo_raro: 1 }))), /campo_raro|Unrecognized/i);
  assert.match(problems(pkg(manifest(), [{ path: 'paginas/otra.html', content: '' }])), /no hay ninguna página/);
  assert.match(problems(pkg(manifest({ paginas: [{ nombre: 'a', titulo: 'A' }, { nombre: 'a', titulo: 'B' }] }))), /repetida/);
  const bad = pkg();
  bad.files[0]!.content = '{ no es json';
  assert.match(problems(bad), /JSON no válido/);
});

test('extensiones: páginas propias con su contenido inicial', () => {
  const result = parsePackage(pkg(manifest({ paginas: [{ nombre: 'agenda', titulo: 'Agenda', menu: true }] }), [{ path: 'paginas/agenda.html', content: '<p>Cargando…</p>' }]));
  assert.ok(result.ok);
  assert.deepEqual(result.extension.manifest.paginas, [{ nombre: 'agenda', titulo: 'Agenda', menu: true }]);
  assert.equal(pageZone('saludo', 'agenda'), 'saludo-pagina-agenda');
});

test('extensiones: zonas propias, versiones y permisos nuevos', () => {
  assert.ok(ownsZone('saludo', 'saludo'));
  assert.ok(ownsZone('saludo', 'saludo-lateral'));
  assert.ok(ownsZone('saludo', 'saludo_2'));
  assert.ok(!ownsZone('saludo', 'saludos'));
  assert.ok(!ownsZone('saludo', 'cabecera'));
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1);
  assert.equal(compareVersions('2.0.0', '2.0.0-beta'), 0);
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1);
  assert.deepEqual(newPermissions(['pagina.zonas'], ['pagina.zonas', 'usuario.basico']), ['usuario.basico']);
});

test('extensiones: los ajustes se validan y se conservan al actualizar', () => {
  const defs: SettingDefinition[] = [
    { clave: 'mensaje', etiqueta: 'Mensaje', tipo: 'texto', defecto: 'Hola' },
    { clave: 'veces', etiqueta: 'Veces', tipo: 'numero', min: 1, max: 5 },
    { clave: 'activo', etiqueta: 'Activo', tipo: 'si_no' },
    { clave: 'modo', etiqueta: 'Modo', tipo: 'opcion', opciones: ['a', { valor: 'b', etiqueta: 'B' }] },
    { clave: 'color', etiqueta: 'Color', tipo: 'color', defecto: '#AABBCC' },
  ];
  assert.deepEqual(mergeSettings(defs), { mensaje: 'Hola', veces: 1, activo: false, modo: 'a', color: '#aabbcc' });
  // Al actualizar: lo que sigue valiendo se queda, lo que no vuelve al defecto, lo que sobra se va.
  assert.deepEqual(mergeSettings(defs, { mensaje: 'Buenas', veces: 9, modo: 'b', viejo: true }), {
    mensaje: 'Buenas',
    veces: 1,
    activo: false,
    modo: 'b',
    color: '#aabbcc',
  });
  const ok = applySettings(defs, {}, { veces: 3, activo: true });
  assert.ok(ok.ok);
  assert.equal(ok.settings.veces, 3);
  const bad = applySettings(defs, {}, { veces: 7, color: 'rojo', nada: 1 });
  assert.equal(bad.ok, false);
  assert.equal((bad as { problems: string[] }).problems.length, 3);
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

async function world() {
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `ext-${n}`, name: `Ext ${n}`, host: `ext-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (label: string, isAdmin: boolean): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(`INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [
      `${label}${n}@example.com`,
      `${label}${n}`,
    ]);
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  return { pool, communityId, service: new ExtensionsService(pool), admin: await viewer('admin', true), member: await viewer('member', false) };
}

test('extensiones: instalar, activar, configurar, actualizar y desinstalar', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();

  await assert.rejects(service.list(member), ForbiddenException);
  await assert.rejects(service.install(member, pkg(), false), ForbiddenException);
  await assert.rejects(service.install(admin, { format: 'goblins-extension', version: 1, files: [] }, false), BadRequestException);

  // Se instala desactivada, con los ajustes por defecto.
  const installed = await service.install(admin, pkg(), false);
  assert.equal(installed.extension.enabled, false);
  assert.deepEqual(installed.extension.settings, { mensaje: 'Hola' });
  assert.deepEqual(await service.active(member), []);
  await assert.rejects(service.install(admin, pkg(), false), ConflictException);

  // Activar y configurar.
  await assert.rejects(service.update(admin, 'saludo', { settings: { mensaje: 5 } }), BadRequestException);
  await service.update(admin, 'saludo', { enabled: true, settings: { mensaje: 'Buenas' } });
  const [active] = await service.active(member);
  assert.equal(active!.key, 'saludo');
  assert.deepEqual(active!.permissions, ['pagina.zonas']);
  assert.deepEqual(active!.settings, { mensaje: 'Buenas' });
  assert.equal(active!.scripts.length, 1);
  assert.equal(active!.css, '');
  assert.deepEqual(active!.pages, []);

  // Revisar una actualización que pide permisos nuevos y trae CSS.
  const next = pkg(manifest({ version: '1.1.0', permisos: ['pagina.zonas', 'pagina.estilos'] }), [{ path: 'styles/a.css', content: '.x{}' }]);
  const check = await service.check(admin, next);
  assert.equal(check.versionChange, 1);
  assert.deepEqual(check.newPermissions, ['pagina.estilos']);
  assert.equal(check.installed?.version, '1.0.0');

  // Al actualizar se conservan los ajustes, y con permisos nuevos se desactiva para revisarla.
  const updated = await service.install(admin, next, true);
  assert.ok(updated.updated);
  assert.deepEqual(updated.disabledForReview, ['pagina.estilos']);
  assert.equal(updated.extension.enabled, false);
  assert.equal(updated.extension.version, '1.1.0');
  assert.deepEqual(updated.extension.settings, { mensaje: 'Buenas' });
  await service.update(admin, 'saludo', { enabled: true });
  assert.match((await service.active(member))[0]!.css, /\.x\{\}/);

  // Editar en el panel: el id no puede cambiar; se conservan los ajustes.
  await assert.rejects(service.saveFiles(admin, 'saludo', pkg(manifest({ id: 'otro', zonas: [{ nombre: 'otro' }] }))), BadRequestException);
  const edited = await service.saveFiles(
    admin,
    'saludo',
    pkg(manifest({ version: '1.1.1', permisos: ['pagina.zonas', 'pagina.estilos'] }), [{ path: 'styles/a.css', content: '.y{}' }]),
  );
  assert.equal(edited.extension.version, '1.1.1');
  assert.equal(edited.extension.enabled, true);
  assert.deepEqual(edited.disabledForReview, []);
  assert.deepEqual(edited.extension.settings, { mensaje: 'Buenas' });

  // Exportar devuelve el paquete tal cual.
  const exported = await service.exportPackage(admin, 'saludo');
  assert.equal(exported.format, 'goblins-extension');
  assert.ok(parsePackage(exported).ok);

  await service.remove(admin, 'saludo');
  assert.deepEqual((await service.list(admin)).extensions, []);
});

test('extensiones: con el permiso extensions.manage se gestionan sin ser administrador', async (t) => {
  if (skipIfNoDb(t)) return;
  const { pool, communityId, service, member } = await world();
  await assert.rejects(service.list(member), ForbiddenException);
  const rule = await setRule(pool, communityId, { userId: member.userId, permission: 'extensions.manage', allowed: true });
  assert.ok(rule.ok);
  assert.deepEqual((await service.list(member)).extensions, []);
});

test('extensiones: datos de la comunidad y de cada miembro', async (t) => {
  if (skipIfNoDb(t)) return;
  const { service, admin, member } = await world();
  const withData = pkg(manifest({ id: 'votos', zonas: [], permisos: ['datos.comunidad', 'datos.miembros'] }));
  await service.install(admin, withData, false);

  // Desactivada: no hay datos.
  await assert.rejects(service.memberData(member, 'votos', { clave: 'voto' }), (e) => e instanceof Error && /activa/.test(e.message));
  await service.update(admin, 'votos', { enabled: true });
  assert.equal((await service.active(member))[0]!.canWriteData, false);
  assert.equal((await service.active(admin))[0]!.canWriteData, true);

  // Comunidad: todos leen, solo quien gestiona escribe.
  await assert.rejects(service.setCommunityData(member, 'votos', 'pregunta', '¿Pizza?'), ForbiddenException);
  await service.setCommunityData(admin, 'votos', 'pregunta', { texto: '¿Pizza?', opciones: ['sí', 'no'] });
  const question = (await service.communityData(member, 'votos', { clave: 'pregunta' })) as { value: unknown };
  assert.deepEqual(question.value, { texto: '¿Pizza?', opciones: ['sí', 'no'] });
  assert.equal(await service.communityData(member, 'votos', { clave: 'nada' }), null);

  // Miembros: cada uno escribe lo suyo; con todos, se ve el de todos.
  await service.setMemberData(member, 'votos', 'voto', 'sí');
  await service.setMemberData(admin, 'votos', 'voto', 'no');
  await service.setMemberData(member, 'votos', 'voto', 'no'); // sustituye
  const mine = (await service.memberData(member, 'votos', { clave: 'voto' })) as { value: unknown };
  assert.equal(mine.value, 'no');
  const all = (await service.memberData(member, 'votos', { clave: 'voto', todos: true })) as { userId: string; value: unknown }[];
  assert.equal(all.length, 2);
  assert.ok(all.every((entry) => entry.value === 'no'));
  await assert.rejects(service.setMemberData(member, 'votos', 'grande', 'x'.repeat(20_000)), BadRequestException);

  // Sin el permiso, no hay datos.
  await assert.rejects(service.memberData(member, 'saludo', { clave: 'x' }));

  // Contador en el panel, borrar todo y desinstalar borra los datos.
  const listed = (await service.list(admin)).extensions.find((e) => e.key === 'votos')!;
  assert.deepEqual([listed.data.community, listed.data.members], [1, 2]);
  assert.equal((await service.clearData(admin, 'votos')).deleted, 3);
  await service.setMemberData(member, 'votos', 'voto', 'sí');
  await service.remove(admin, 'votos');
  await service.install(admin, withData, false);
  await service.update(admin, 'votos', { enabled: true });
  assert.equal(await service.memberData(member, 'votos', { clave: 'voto' }), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCustomization, loadSass } from './compile';

const sassAvailable = loadSass().then(
  () => true,
  () => false,
);

test('compilar: theme.json elige la librería y se valida', async () => {
  const ok = await compileCustomization([{ path: 'config/theme.json', content: '{ "library": "bulma", "otra": 1 }' }]);
  assert.ok(ok.ok);
  assert.equal(ok.library, 'bulma');
  const none = await compileCustomization([]);
  assert.ok(none.ok);
  assert.equal(none.library, 'ninguna');

  const bad = await compileCustomization([{ path: 'config/theme.json', content: '{ "library": "material" }' }]);
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.problems[0]!.message.includes('bootstrap'));
  const broken = await compileCustomization([{ path: 'config/theme.json', content: '{\n "library": \n}' }]);
  assert.ok(!broken.ok && broken.problems[0]!.file === 'config/theme.json');
  const otherJson = await compileCustomization([{ path: 'config/menu.json', content: '[1,' }]);
  assert.ok(!otherJson.ok && otherJson.problems[0]!.file === 'config/menu.json');
});

test('compilar: los .css van en orden y custom.css al final; plantillas y páginas no entran', async () => {
  const result = await compileCustomization([
    { path: 'styles/custom.css', content: '.c{}' },
    { path: 'styles/b.css', content: '.b{}' },
    { path: 'styles/a.css', content: '.a{}' },
    { path: 'styles/vacio.css', content: '  ' },
    { path: 'templates/header.html', content: '<p>x</p>' },
  ]);
  assert.ok(result.ok);
  assert.ok(result.css.indexOf('.a{}') < result.css.indexOf('.b{}'));
  assert.ok(result.css.indexOf('.b{}') < result.css.indexOf('.c{}'));
  assert.ok(!result.css.includes('vacio'));
  assert.ok(!result.css.includes('<p>'));
});

test('compilar: el JavaScript se comprueba sin ejecutarse y cada archivo va por separado', async () => {
  const ran = (globalThis as { ranCustomJs?: boolean }).ranCustomJs;
  const result = await compileCustomization([
    { path: 'scripts/custom.js', content: 'globalThis.ranCustomJs = true;' },
    { path: 'scripts/a.js', content: 'console.log(1)' },
  ]);
  assert.ok(result.ok);
  assert.deepEqual(result.scripts.map((s) => s.path), ['scripts/a.js', 'scripts/custom.js']);
  assert.equal((globalThis as { ranCustomJs?: boolean }).ranCustomJs, ran, 'no se ejecuta en el servidor');

  const bad = await compileCustomization([{ path: 'scripts/custom.js', content: 'let a = 1;\nfunction (' }]);
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.problems[0]!.file === 'scripts/custom.js');
  assert.ok(!bad.ok && bad.problems[0]!.message.startsWith('Error de sintaxis'));
});

test('compilar: SCSS con @use entre archivos de styles/ (necesita Dart Sass)', async (t) => {
  if (!(await sassAvailable)) return t.skip('Dart Sass no está instalado aquí');
  const result = await compileCustomization([
    { path: 'styles/main.scss', content: "@use 'variables' as *;\n@use 'partes/botones';\n.t { color: $c; }" },
    { path: 'styles/variables.scss', content: '$c: #123456;' },
    { path: 'styles/partes/_botones.scss', content: ".btn { padding: 1px; }" },
    { path: 'styles/custom.css', content: '.z{}' },
  ]);
  assert.ok(result.ok, JSON.stringify(!result.ok && result.problems));
  assert.match(result.css, /color: #123456/);
  assert.match(result.css, /\.btn/);
  assert.ok(result.css.indexOf('#123456') < result.css.indexOf('.z{}'));

  const error = await compileCustomization([{ path: 'styles/main.scss', content: '.a {\n  color: $nope;\n}' }]);
  assert.equal(error.ok, false);
  assert.ok(!error.ok && error.problems[0]!.line === 2);
  // No se puede leer nada fuera de styles/ de la comunidad.
  const outside = await compileCustomization([{ path: 'styles/main.scss', content: "@use '../../etc/passwd';" }]);
  assert.equal(outside.ok, false);
});

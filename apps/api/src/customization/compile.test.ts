import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileCustomization, loadMarked, loadSass } from './compile';
import { ORIGINAL_FILES } from './page-templates';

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

test('compilar: zonas de templates/ sin comentarios; las demás plantillas no son zonas', async () => {
  const result = await compileCustomization([
    { path: 'templates/header.html', content: '<!-- nota -->\n<div class="banner">Hola</div>' },
    { path: 'templates/footer.html', content: '<!-- solo un comentario -->\n' },
    { path: 'templates/sidebar.html', content: '<p>Lateral</p>' },
    { path: 'templates/topic.html', content: '<p>para la fase 6</p>' },
  ]);
  assert.ok(result.ok);
  assert.deepEqual(result.zones, { header: '<div class="banner">Hola</div>', sidebar: '<p>Lateral</p>' });
});

test('compilar: páginas HTML con su título; nombres con puntos o repetidos dan error', async () => {
  const result = await compileCustomization([
    { path: 'pages/normas.html', content: '<h2>Normas de <b>la casa</b></h2><p>Respeto.</p>' },
    { path: 'pages/guia/primeros-pasos.html', content: '<p>Sin título</p>' },
    { path: 'pages/vacia.html', content: '  ' },
  ]);
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result.pages).sort(), ['guia/primeros-pasos', 'normas']);
  assert.equal(result.pages.normas!.title, 'Normas de la casa');
  assert.equal(result.pages['guia/primeros-pasos']!.title, 'Primeros pasos');

  const dotted = await compileCustomization([{ path: 'pages/a.b.html', content: '<p>x</p>' }]);
  assert.ok(!dotted.ok && dotted.problems[0]!.message.includes('sin puntos'));
  const twice = await compileCustomization([
    { path: 'pages/normas.html', content: '<p>a</p>' },
    { path: 'pages/Normas.md', content: '# b' },
  ]);
  assert.ok(!twice.ok && twice.problems[0]!.message.includes('mismo nombre'));
});

test('compilar: páginas en Markdown (necesita marked)', async (t) => {
  const available = await loadMarked().then(
    () => true,
    () => false,
  );
  if (!available) return t.skip('marked no está instalado aquí');
  const result = await compileCustomization([{ path: 'pages/ayuda.md', content: '# Ayuda\n\nTexto **fuerte** y [enlace](https://example.com).\n\n- uno\n- dos' }]);
  assert.ok(result.ok, JSON.stringify(!result.ok && result.problems));
  assert.equal(result.pages.ayuda!.title, 'Ayuda');
  assert.match(result.pages.ayuda!.html, /<strong>fuerte<\/strong>/);
  assert.match(result.pages.ayuda!.html, /<li>uno<\/li>/);
});

test('compilar: variables propias validadas; plantillas con errores no se publican', async () => {
  const ok = await compileCustomization([
    { path: 'config/variables.json', content: '{ "banner_navidad": "<b>¡Feliz Navidad!</b>", "anio": 2026, "activo": true }' },
    { path: 'templates/header.html', content: '{% si usuario.es_admin %}{{ banner_navidad }}{% finsi %}' },
  ]);
  assert.ok(ok.ok, JSON.stringify(!ok.ok && ok.problems));
  assert.deepEqual(ok.variables, { banner_navidad: '<b>¡Feliz Navidad!</b>', anio: 2026, activo: true });

  const bad = await compileCustomization([
    { path: 'config/variables.json', content: '{ "Mal Nombre": "x", "usuario": "x", "lista": [1] }' },
    { path: 'templates/footer.html', content: '{% para x en y %}sin cerrar' },
  ]);
  assert.equal(bad.ok, false);
  const messages = !bad.ok ? bad.problems.map((p) => `${p.file}: ${p.message}`).join('\n') : '';
  assert.match(messages, /Mal Nombre/);
  assert.match(messages, /variable de Goblins/);
  assert.match(messages, /lista/);
  assert.match(messages, /templates\/footer\.html: Plantilla/);
});

test('compilar: las plantillas originales de página son válidas y se publican con las zonas', async () => {
  const result = await compileCustomization(
    Object.entries(ORIGINAL_FILES).map(([path, content]) => ({ path, content })),
  );
  assert.ok(result.ok, JSON.stringify(!result.ok && result.problems));
  assert.ok(result.zones.portada && result.zones.foro && result.zones['componentes/migas'] && result.zones['layouts/pagina']);
});

test('compilar: componentes y layouts viajan con las zonas y se comprueban', async () => {
  const ok = await compileCustomization([
    { path: 'templates/componentes/tarjeta.html', content: '<!-- nota -->\n<div>{{ titulo }}</div>' },
    { path: 'templates/componentes/vacio.html', content: '' },
    { path: 'templates/layouts/base.html', content: '<main>{% bloque contenido %}{% finbloque %}</main>' },
    { path: 'templates/header.html', content: '{% incluir "tarjeta" titulo: "Hola" %}{% incluir "vacio" %}' },
    { path: 'pages/info.html', content: '{% extender "base" %}{% bloque contenido %}<h1>Info</h1>{% finbloque %}' },
  ]);
  assert.ok(ok.ok, JSON.stringify(!ok.ok && ok.problems));
  assert.equal(ok.zones['componentes/tarjeta'], '<div>{{ titulo }}</div>');
  assert.equal(ok.zones['componentes/vacio'], '');
  assert.ok(ok.zones['layouts/base']);

  const missing = await compileCustomization([{ path: 'templates/footer.html', content: '<p>\n{% incluir "nada" %}</p>' }]);
  assert.ok(!missing.ok);
  assert.deepEqual(
    [missing.problems[0]!.file, missing.problems[0]!.line],
    ['templates/footer.html', 2],
  );
  assert.match(missing.problems[0]!.message, /templates\/componentes\/nada\.html/);

  const dynamic = await compileCustomization([{ path: 'templates/footer.html', content: '{% incluir cual %}' }]);
  assert.ok(!dynamic.ok && dynamic.problems.some((p) => /comillas/.test(p.message)));

  const loop = await compileCustomization([
    { path: 'templates/componentes/a.html', content: '{% incluir "b" %}' },
    { path: 'templates/componentes/b.html', content: '{% incluir "a" %}' },
    { path: 'templates/componentes/c.html', content: '{% incluir "c" %}' },
  ]);
  assert.ok(!loop.ok);
  assert.equal(loop.problems.filter((p) => /círculo/.test(p.message)).length, 2);

  const badName = await compileCustomization([{ path: 'templates/componentes/Mayus.html', content: 'x' }]);
  assert.ok(!badName.ok && /minúsculas/.test(badName.problems[0]!.message));
});

test('compilar: "cssBase" en theme.json quita o deja el CSS base de Goblins', async () => {
  const normal = await compileCustomization([]);
  assert.ok(normal.ok && normal.baseCss === true);
  const off = await compileCustomization([{ path: 'config/theme.json', content: '{ "library": "ninguna", "cssBase": false }' }]);
  assert.ok(off.ok && off.baseCss === false);
  const bad = await compileCustomization([{ path: 'config/theme.json', content: '{ "cssBase": "no" }' }]);
  assert.ok(!bad.ok && /cssBase/.test(bad.problems[0]!.message));
});

test('compilar: la apariencia de theme.json se convierte en variables del CSS base', async () => {
  const result = await compileCustomization([
    {
      path: 'config/theme.json',
      content: JSON.stringify({
        colores: { principal: '#8a2be2', fondo: 'rgb(20, 20, 30)', texto: 'white' },
        tipografia: { texto: 'sistema', titulos: 'Cinzel', tamano: 17 },
        formas: { radio: 8, sombras: false },
        fondo_decorado: false,
        movil: { tamano: 15 },
      }),
    },
    { path: 'styles/custom.css', content: '.mio{}' },
  ]);
  assert.ok(result.ok, JSON.stringify(!result.ok && result.problems));
  assert.match(result.css, /--moss: #8a2be2;/);
  assert.match(result.css, /--bg: rgb\(20, 20, 30\);/);
  assert.match(result.css, /--font-head: 'Cinzel'/);
  assert.match(result.css, /background-image: none;/);
  assert.match(result.css, /@media \(max-width: 900px\)/);
  assert.ok(result.css.indexOf('--moss') < result.css.indexOf('.mio{}'), 'tu CSS va después y gana');

  for (const bad of [{ colores: { principal: 'red; } body { x' } }, { tipografia: { texto: 'a{b}' } }, { colores: { inventado: '#fff' } }, { formas: { radio: 500 } }]) {
    const r = await compileCustomization([{ path: 'config/theme.json', content: JSON.stringify(bad) }]);
    assert.ok(!r.ok && r.problems[0]!.file === 'config/theme.json', JSON.stringify(bad));
  }
  const nothing = await compileCustomization([{ path: 'config/theme.json', content: '{ "library": "ninguna" }' }]);
  assert.ok(nothing.ok && !nothing.css.includes('apariencia'));
});

test('compilar: iconos propios saneados y los que usan las plantillas deben existir', async () => {
  const result = await compileCustomization([
    {
      path: 'icons/dado.svg',
      content:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><script>alert(1)</script><path d="M1 1h22" fill="url(#g)"/><rect style="x" fill="url(https://mal.example/x)" width="2" height="2"/><foreignObject><p>x</p></foreignObject><use href="#a"/></svg>',
    },
    { path: 'templates/header.html', content: '{{ "dado" | icono }} {{ "dados" | icono: 20 }} {{ "dices" | icono }}' },
  ]);
  assert.ok(result.ok, JSON.stringify(!result.ok && result.problems));
  const svg = result.zones['iconos/dado']!;
  assert.match(svg, /^<svg/);
  assert.match(svg, /viewBox="0 0 24 24"/);
  assert.match(svg, /fill="url\(#g\)"/);
  for (const bad of ['onload', '<script', 'alert', 'mal.example', 'style=', 'foreignObject', '<use']) assert.ok(!svg.includes(bad), bad);
  const notSvg = await compileCustomization([{ path: 'icons/x.svg', content: '<p>hola</p>' }]);
  assert.ok(!notSvg.ok && /SVG/.test(notSvg.problems[0]!.message));
  const badName = await compileCustomization([{ path: 'icons/sub/x.svg', content: '<svg/>' }]);
  assert.ok(!badName.ok && /icons\/<nombre>\.svg/.test(badName.problems[0]!.message));
});

test('compilar: los iconos que usan las plantillas deben existir (propios o de Lucide)', async () => {
  const ok = await compileCustomization([{ path: 'templates/header.html', content: '{{ "dados" | icono: 20 }} {{ "dices" | icono }}' }]);
  assert.ok(ok.ok, JSON.stringify(!ok.ok && ok.problems));
  const missing = await compileCustomization([{ path: 'templates/footer.html', content: '<p>\n{{ "inventado" | icono }}</p>' }]);
  assert.ok(!missing.ok);
  assert.deepEqual([missing.problems[0]!.file, missing.problems[0]!.line], ['templates/footer.html', 2]);
  assert.match(missing.problems[0]!.message, /icons\/inventado\.svg/);

});

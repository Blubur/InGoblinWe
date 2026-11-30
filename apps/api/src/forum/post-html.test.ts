import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPostHtml } from './post-html';

const clean = (html: string, scripts = false) => cleanPostHtml(html, scripts).html;

test('HTML de mensajes: conserva el formato y casi todo el style (grid, flex, position)', () => {
  const html = '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;position:absolute;color:#c0f"><p><strong>a</strong> <em>b</em></p></div>';
  assert.equal(clean(html), html);
  assert.equal(clean('<ul><li>uno</li></ul><table><tr><td colspan="2">x</td></tr></table>'), '<ul><li>uno</li></ul><table><tr><td colspan="2">x</td></tr></table>');
});

test('HTML de mensajes: quita lo que ejecuta código o se sale del mensaje', () => {
  assert.equal(clean('<p onclick="robar()" onmouseover="x">hola</p>'), '<p>hola</p>');
  assert.equal(clean('<a href="javascript:alert(1)">x</a>'), '<a target="_blank" rel="nofollow ugc noopener noreferrer">x</a>');
  assert.equal(clean('<a href="data:text/html,hola">x</a>'), '<a target="_blank" rel="nofollow ugc noopener noreferrer">x</a>');
  for (const bad of [
    '<iframe src="https://youtube.com/embed/x"></iframe>',
    '<svg><script>alert(1)</script></svg>',
    '<style>body{display:none}</style>',
    '<form action="https://x"><input name="clave"></form>',
    '<object data="x"></object><embed src="x">',
    '<math><mi>x</mi></math>',
    '<base href="https://malo.es">',
    '<meta http-equiv="refresh" content="0;url=https://malo.es">',
  ]) {
    assert.equal(clean(`${bad}ok`), 'ok', bad);
  }
});

test('HTML de mensajes: en style no pasan url() sin https, expression, behavior ni escapes', () => {
  assert.equal(clean('<p style="background:url(http://x/a.png)">a</p>'), '<p>a</p>');
  assert.equal(clean('<p style="background:url(javascript:alert(1))">a</p>'), '<p>a</p>');
  assert.equal(clean('<p style="width:expression(alert(1))">a</p>'), '<p>a</p>');
  assert.equal(clean('<p style="behavior:url(https://x/a.htc);-moz-binding:url(https://x)">a</p>'), '<p>a</p>');
  assert.equal(clean('<p style="background:u\\72l(http://x)">a</p>'), '<p>a</p>');
  assert.equal(clean('<p style="background-image:url(https://i.imgur.com/a.png)">a</p>'), '<p style="background-image:url(https://i.imgur.com/a.png)">a</p>');
});

test('HTML de mensajes: imágenes solo https, sin referer y diferidas; enlaces en pestaña nueva', () => {
  assert.equal(clean('<img src="http://x/a.png">t'), 't');
  assert.equal(clean('<img src="//x/a.png">t'), 't');
  assert.equal(
    clean('<img src="https://x/a.png" onerror="robar()" alt="a">'),
    '<img src="https://x/a.png" alt="a" loading="lazy" referrerpolicy="no-referrer" />',
  );
  assert.equal(
    clean('<a href="https://ejemplo.es" target="_self" rel="dofollow">e</a>'),
    '<a href="https://ejemplo.es" target="_blank" rel="nofollow ugc noopener noreferrer">e</a>',
  );
});

test('HTML de mensajes: scripts solo por enlace https y solo con permiso; el código de dentro se descarta', () => {
  const widget = '<script src="https://cdn.ejemplo.es/w.js"></script>';
  assert.deepEqual(cleanPostHtml(`<p>a</p>${widget}`, false), { html: '<p>a</p>', hasScripts: false, isEmpty: false });
  const allowed = cleanPostHtml(`<p>a</p><script src="https://cdn.ejemplo.es/w.js" onload="x">robar()</script>`, true);
  assert.equal(allowed.html, '<p>a</p><script src="https://cdn.ejemplo.es/w.js" async></script>');
  assert.equal(allowed.hasScripts, true);
  assert.equal(clean('<script>robar()</script>ok', true), 'ok');
  assert.equal(clean('<script src="http://cdn.x/w.js"></script>ok', true), 'ok');
  assert.equal(clean('<script src="javascript:alert(1)"></script>ok', true), 'ok');
  assert.equal(clean('<script src="data:text/javascript,alert(1)"></script>ok', true), 'ok');
  // Un mensaje que solo trae un widget no está vacío.
  assert.equal(cleanPostHtml(widget, true).isEmpty, false);
});

test('HTML de mensajes: vacío si no queda texto ni imágenes', () => {
  assert.equal(cleanPostHtml('<p>&nbsp;</p><p> </p>', false).isEmpty, true);
  assert.equal(cleanPostHtml('<script>x</script>', false).isEmpty, true);
  assert.equal(cleanPostHtml('<img src="https://x/a.png">', false).isEmpty, false);
  assert.equal(cleanPostHtml('&lt;b&gt;', false).html, '&lt;b&gt;');
});

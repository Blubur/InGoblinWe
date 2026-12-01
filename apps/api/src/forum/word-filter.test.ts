import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterHtml, filterText } from './word-filter';

const entries = [
  { palabra: 'tonto', accion: 'censurar' as const },
  { palabra: 'cañón', accion: 'censurar' as const },
  { palabra: 'compra-ya.com', accion: 'bloquear' as const },
];

test('filtro de palabras: censura palabras completas sin tocar el HTML', () => {
  const result = filterHtml('<p class="tonto">Eres TONTO, tontorrón y <a href="/tonto">tonto</a>. Un cañón.</p>', entries);
  assert.ok(result.ok);
  assert.equal(result.text, '<p class="tonto">Eres *****, tontorrón y <a href="/tonto">*****</a>. Un *****.</p>');
  assert.equal(result.censored, true);
});

test('filtro de palabras: bloquea y no confunde símbolos de la palabra con expresiones', () => {
  assert.deepEqual(filterHtml('<p>Entra en compra-ya.com</p>', entries), { ok: false, word: 'compra-ya.com' });
  assert.deepEqual(filterText('compra-yaXcom', entries), { ok: true, text: 'compra-yaXcom', censored: false });
  assert.deepEqual(filterText('Sin nada raro', []), { ok: true, text: 'Sin nada raro', censored: false });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from '@goblins/database';
import { BlockMatcher, Blocklist, emailMatches, normalizeBlockValue, normalizeIp } from './blocklist';

test('normalizeIp: quita el prefijo de IPv4 dentro de IPv6 y pasa a minúsculas', () => {
  assert.equal(normalizeIp('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(normalizeIp(' 2001:DB8::1 '), '2001:db8::1');
  assert.equal(normalizeIp('203.0.113.7'), '203.0.113.7');
});

test('normalizeBlockValue: IPs y rangos válidos, con la dirección de red canónica', () => {
  assert.equal(normalizeBlockValue('ip', ' 203.0.113.7 '), '203.0.113.7');
  assert.equal(normalizeBlockValue('ip', '203.0.113.77/24'), '203.0.113.0/24');
  assert.equal(normalizeBlockValue('ip', '10.1.2.3/8'), '10.0.0.0/8');
  assert.equal(normalizeBlockValue('ip', '203.0.113.7/32'), '203.0.113.7');
  assert.equal(normalizeBlockValue('ip', '::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(normalizeBlockValue('ip', '2001:DB8:abcd:1234::99/48'), '2001:db8:abcd::/48');
  assert.equal(normalizeBlockValue('ip', '2001:db8::1'), '2001:db8::1');
  assert.equal(normalizeBlockValue('ip', '2001:db8:0:0:1::/64'), '2001:db8::/64');
});

test('normalizeBlockValue: rechaza IPs mal escritas y rangos demasiado grandes', () => {
  for (const bad of ['', 'hola', '300.1.1.1', '1.2.3', '1.2.3.4/7', '1.2.3.4/33', '1.2.3.4/ 8', '1.2.3.4/8/9', '2001:db8::/15', '::/0', '1.2.3.4/-1']) {
    assert.equal(normalizeBlockValue('ip', bad), null, bad);
  }
});

test('normalizeBlockValue: correos completos y dominios (con o sin @ delante)', () => {
  assert.equal(normalizeBlockValue('email', ' Spam@Ejemplo.COM '), 'spam@ejemplo.com');
  assert.equal(normalizeBlockValue('email', '@Ejemplo.com'), '@ejemplo.com');
  assert.equal(normalizeBlockValue('email', 'correo-basura.net'), '@correo-basura.net');
  for (const bad of ['', '@', 'sin-punto', '@sin-punto', 'a b@ejemplo.com', '@@ejemplo.com', 'nombre@', '@-mal.com', 'x@y@z.com']) {
    assert.equal(normalizeBlockValue('email', bad), null, bad);
  }
});

test('emailMatches: dirección exacta, dominio y subdominios; no confunde dominios parecidos', () => {
  assert.equal(emailMatches('spam@ejemplo.com', 'SPAM@ejemplo.com'), true);
  assert.equal(emailMatches('spam@ejemplo.com', 'otro@ejemplo.com'), false);
  assert.equal(emailMatches('@ejemplo.com', 'quien@ejemplo.com'), true);
  assert.equal(emailMatches('@ejemplo.com', 'quien@mail.ejemplo.com'), true);
  assert.equal(emailMatches('@ejemplo.com', 'quien@noejemplo.com'), false);
  assert.equal(emailMatches('@ejemplo.com', 'ejemplo.com@otro.net'), false);
});

test('BlockMatcher: IPs sueltas, rangos IPv4 e IPv6 e IPv4 dentro de IPv6', () => {
  const matcher = new BlockMatcher([
    { kind: 'ip', value: '198.51.100.9' },
    { kind: 'ip', value: '203.0.113.0/24' },
    { kind: 'ip', value: '2001:db8::/32' },
    { kind: 'email', value: '@ejemplo.com' },
    { kind: 'ip', value: 'esto-no-es-una-ip' },
  ]);
  assert.equal(matcher.ipBlocked('198.51.100.9'), true);
  assert.equal(matcher.ipBlocked('198.51.100.10'), false);
  assert.equal(matcher.ipBlocked('203.0.113.250'), true);
  assert.equal(matcher.ipBlocked('::ffff:203.0.113.1'), true);
  assert.equal(matcher.ipBlocked('203.0.114.1'), false);
  assert.equal(matcher.ipBlocked('2001:db8:1::5'), true);
  assert.equal(matcher.ipBlocked('2001:db9::5'), false);
  assert.equal(matcher.ipBlocked('desconocida'), false);
  assert.equal(matcher.ipBlocked(undefined), false);
  assert.equal(matcher.emailBlocked('a@ejemplo.com'), true);
  assert.equal(matcher.emailBlocked('a@otro.com'), false);
  assert.equal(matcher.emailBlocked(undefined), false);
});

/** Pool simulado: cuenta las lecturas y devuelve las filas que se le den. */
function fakePool(rows: () => unknown[], fail = false) {
  let reads = 0;
  const pool = {
    query: async () => {
      reads++;
      if (fail) throw new Error('sin base de datos');
      return { rows: rows(), rowCount: 0 };
    },
  } as unknown as Pool;
  return { pool, reads: () => reads };
}

const row = (kind: string, value: string) => ({
  id: 'x',
  kind,
  value,
  reason: '',
  created_by_email: null,
  created_at: new Date(),
  expires_at: null,
});

test('Blocklist: guarda la lista en memoria el tiempo indicado y la vuelve a leer al invalidarla', async () => {
  let entries = [row('ip', '203.0.113.7')];
  let clock = 0;
  const { pool, reads } = fakePool(() => entries);
  const blocklist = new Blocklist(pool, 1000, () => clock);
  assert.equal(await blocklist.ipBlocked('203.0.113.7'), true);
  assert.equal(await blocklist.emailBlocked('a@b.com'), false);
  assert.equal(reads(), 1);
  // Cambia en la base de datos, pero sigue la copia en memoria hasta que caduca.
  entries = [row('email', '@b.com')];
  assert.equal(await blocklist.ipBlocked('203.0.113.7'), true);
  clock = 1500;
  assert.equal(await blocklist.ipBlocked('203.0.113.7'), false);
  assert.equal(await blocklist.emailBlocked('a@b.com'), true);
  assert.equal(reads(), 2);
  entries = [];
  blocklist.invalidate();
  assert.equal(await blocklist.emailBlocked('a@b.com'), false);
  assert.equal(reads(), 3);
});

test('Blocklist: dos consultas a la vez leen la base de datos una sola vez; si falla, no bloquea a nadie', async () => {
  const { pool, reads } = fakePool(() => [row('ip', '203.0.113.7')]);
  const blocklist = new Blocklist(pool);
  const results = await Promise.all([blocklist.ipBlocked('203.0.113.7'), blocklist.ipBlocked('203.0.113.8')]);
  assert.deepEqual(results, [true, false]);
  assert.equal(reads(), 1);

  const broken = new Blocklist(fakePool(() => [], true).pool);
  assert.equal(await broken.ipBlocked('203.0.113.7'), false);
});

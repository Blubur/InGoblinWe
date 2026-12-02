import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  matchTotp,
  normalizeRecoveryCode,
  otpauthUri,
  totpCode,
  totpStep,
} from './totp';

// Clave de los ejemplos del RFC 6238 (SHA-1): «12345678901234567890» en base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('totp: coincide con los vectores del RFC 6238 (las 6 últimas cifras de los de 8)', () => {
  const vectors: [number, string][] = [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ];
  for (const [seconds, code] of vectors) assert.equal(totpCode(RFC_SECRET, totpStep(seconds * 1000)), code, String(seconds));
});

test('totp: base32 de ida y vuelta, y la clave nueva tiene 160 bits', () => {
  assert.equal(base32Encode(Buffer.from('12345678901234567890')), RFC_SECRET);
  assert.equal(base32Decode(RFC_SECRET).toString(), '12345678901234567890');
  assert.deepEqual(base32Decode('gezd gnbv-gy3t'), base32Decode('GEZDGNBVGY3T'));
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(base32Decode(secret).length, 20);
  assert.throws(() => base32Decode('no-vale-1'));
});

test('totp: acepta el paso actual y uno a cada lado; nada más, y solo 6 cifras', () => {
  const now = 1_700_000_000_000;
  const step = totpStep(now);
  assert.equal(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now), step);
  assert.equal(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now), step - 1);
  assert.equal(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now), step + 1);
  assert.equal(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now), null);
  assert.equal(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now), null);
  const spaced = totpCode(RFC_SECRET, step).replace(/^(\d{3})/, '$1 ');
  assert.equal(matchTotp(RFC_SECRET, spaced, now), step, 'los espacios no importan');
  assert.equal(matchTotp(RFC_SECRET, '12345', now), null);
  assert.equal(matchTotp(RFC_SECRET, 'abcdef', now), null);
});

test('totp: enlace otpauth para la app', () => {
  const uri = otpauthUri(RFC_SECRET, 'ana@example.com');
  assert.ok(uri.startsWith('otpauth://totp/Goblins%3Aana%40example.com?'));
  const params = new URL(uri).searchParams;
  assert.equal(params.get('secret'), RFC_SECRET);
  assert.equal(params.get('issuer'), 'Goblins');
  assert.equal(params.get('digits'), '6');
  assert.equal(params.get('period'), '30');
});

test('códigos de recuperación: 10 distintos, se reconocen y su hash no depende de cómo se escriban', () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) {
    assert.match(code, /^[a-z2-7]{4}-[a-z2-7]{4}$/);
    assert.equal(looksLikeRecoveryCode(code), true);
  }
  const [first] = codes as [string];
  assert.equal(normalizeRecoveryCode(` ${first.toUpperCase().replace('-', ' ')} `), first);
  assert.equal(hashRecoveryCode(first.replace('-', '').toUpperCase()), hashRecoveryCode(first));
  assert.equal(looksLikeRecoveryCode('123456'), false, 'un código de la app no se confunde');
});

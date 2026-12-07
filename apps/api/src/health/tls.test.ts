import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tlsAllowed } from './tls';

const options = {
  baseDomain: 'ingoblin.com',
  lookup: async (host: string) => (host === 'bosque.ingoblin.com' || host === 'foro.propio.es' ? { id: '1' } : null),
};

test('certificados: la plataforma, www y las comunidades que existen', async () => {
  assert.equal(await tlsAllowed('ingoblin.com', options), true);
  assert.equal(await tlsAllowed('INGOBLIN.com.', options), true);
  assert.equal(await tlsAllowed('www.ingoblin.com', options), true);
  assert.equal(await tlsAllowed('bosque.ingoblin.com', options), true);
  assert.equal(await tlsAllowed('foro.propio.es', options), true);
});

test('certificados: nada de dominios ajenos, inventados o mal formados', async () => {
  assert.equal(await tlsAllowed('nadie.ingoblin.com', options), false);
  assert.equal(await tlsAllowed('ejemplo.com', options), false);
  assert.equal(await tlsAllowed('127.0.0.1', options), false);
  assert.equal(await tlsAllowed('', options), false);
  assert.equal(await tlsAllowed(undefined, options), false);
  assert.equal(await tlsAllowed('a b.com', options), false);
});

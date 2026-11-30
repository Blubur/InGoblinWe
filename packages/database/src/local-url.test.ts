import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocalDatabaseUrl } from './local-url';

test('isLocalDatabaseUrl: localhost, 127.x e IPv6 de bucle son locales', () => {
  for (const url of [
    'postgresql://goblins:pw@127.0.0.1:5432/goblins',
    'postgresql://goblins:pw@localhost:5432/goblins',
    'postgres://postgres@localhost/postgres',
    'postgresql://u:p@LOCALHOST/db',
    'postgresql://u:p@[::1]:5432/db',
    'postgresql://u:p@127.1.2.3/db',
  ]) {
    assert.equal(isLocalDatabaseUrl(url), true, url);
  }
});

test('isLocalDatabaseUrl: un servidor remoto, o algo que no es una URL, no es local', () => {
  for (const url of [
    'postgresql://u:p@ep-cool-name-123456.eu-west-2.aws.neon.tech/neondb?sslmode=require',
    'postgresql://u:p@db.example.com:5432/goblins',
    'postgresql://u:p@localhost.example.com/db',
    'postgresql://u:p@127.0.0.1.example.com/db',
    'postgresql://u:p@10.0.0.5/db',
    'no es una url',
    '',
  ]) {
    assert.equal(isLocalDatabaseUrl(url), false, url);
  }
});

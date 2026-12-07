import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { buildSpec, collectRoutes, loadCompiled, SPEC_FILE, SRC_ROOT, undocumentedBodies } from './generate';

type Operation = { operationId: string; requestBody?: { content: { 'application/json': { schema: { $ref?: string } } } } };
type Spec = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, { required?: string[] }> } };

const REGENERATE = 'Regenera la descripción: pnpm --filter @goblins/api openapi';

function routeKeys(spec: Spec): string[] {
  return Object.entries(spec.paths)
    .flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`))
    .sort();
}

test('openapi: apps/api/openapi.json está al día con los controladores', () => {
  const routes = collectRoutes(SRC_ROOT);
  const committed = JSON.parse(fs.readFileSync(SPEC_FILE, 'utf8')) as Spec;
  const fromCode = routes.map((route) => `${route.method.toUpperCase()} ${route.path}`).sort();
  assert.deepEqual(routeKeys(committed), fromCode, REGENERATE);
  // Y cada cuerpo apunta al mismo esquema (por nombre) que el código.
  const fresh = buildSpec(routes, loadCompiled, '0') as unknown as Spec;
  for (const [path, operations] of Object.entries(fresh.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      const expected = operation.requestBody?.content['application/json'].schema.$ref;
      const actual = committed.paths[path]?.[method]?.requestBody?.content['application/json'].schema.$ref;
      assert.equal(actual, expected, `${method.toUpperCase()} ${path}: ${REGENERATE}`);
    }
  }
});

test('openapi: rutas, parámetros y esquemas', () => {
  const routes = collectRoutes(SRC_ROOT);
  assert.ok(routes.length > 200);
  assert.deepEqual(undocumentedBodies(routes), [], 'Valida el cuerpo con parse(esquema, body) o añádelo a BODY_OVERRIDES');

  const spec = buildSpec(routes, loadCompiled, '1.2.3') as unknown as Spec & { info: { version: string } };
  assert.equal(spec.info.version, '1.2.3');
  const ids = routes.map((route) => `${route.controller}_${route.handler}`);
  assert.equal(new Set(ids).size, ids.length, 'operationId repetido');

  const create = spec.paths['/api/v1/categories']!.post!;
  assert.equal(create.operationId, 'ForumController_createCategory');
  assert.equal(create.requestBody?.content['application/json'].schema.$ref, '#/components/schemas/createCategorySchema');
  assert.deepEqual(spec.components.schemas.createCategorySchema!.required, ['name']);

  const topics = routes.find((route) => route.path === '/api/v1/forums/{id}/topics' && route.method === 'get')!;
  assert.equal(topics.scope, 'comunidad');
  assert.deepEqual(topics.params.map((param) => param.name), ['id']);
  assert.ok(topics.query);

  const deleteCategory = routes.find((route) => route.path === '/api/v1/categories/{id}' && route.method === 'delete')!;
  assert.equal(deleteCategory.status, 204);
  assert.equal(routes.find((route) => route.path === '/api/v1/platform/library/pending')?.scope, 'propietaria');
  // parse(esquema, body ?? {}): cuerpo opcional.
  assert.equal(routes.find((route) => route.path === '/api/v1/shop/items/{id}/buy')?.bodyOptional, true);
});

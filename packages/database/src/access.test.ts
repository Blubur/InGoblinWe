import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AccessResolver,
  ADMIN_TOOL_PERMISSIONS,
  COMMUNITY_ONLY_PERMISSIONS,
  isPermission,
  type CategoryNode,
  type ForumNode,
  type Rule,
  type TopicNode,
} from './access';

const ME = 'user-me';
const GROUP_A = 'group-a';
const GROUP_B = 'group-b';

const cat = (id: string, access: 'public' | 'private' = 'public', visibility: 'visible' | 'secret' = 'visible'): CategoryNode => ({
  id,
  access,
  visibility,
});
const forum = (
  id: string,
  categoryId: string,
  options: { parent?: string; access?: 'public' | 'private'; visibility?: 'visible' | 'secret' } = {},
): ForumNode => ({
  id,
  categoryId,
  parentForumId: options.parent ?? null,
  access: options.access ?? 'public',
  visibility: options.visibility ?? 'visible',
});
const rule = (
  permission: string,
  allowed: boolean,
  who: { group?: string; user?: string },
  scope: { category?: string; forum?: string; topic?: string } = {},
): Rule => ({
  groupId: who.group ?? null,
  userId: who.user ?? null,
  categoryId: scope.category ?? null,
  forumId: scope.forum ?? null,
  topicId: scope.topic ?? null,
  permission,
  allowed,
});
const resolver = (categories: CategoryNode[], forums: ForumNode[], rules: Rule[] = [], isAdmin = false) =>
  new AccessResolver(ME, isAdmin, categories, forums, rules);

test('acceso: lo público lo lee cualquier miembro; los ids desconocidos devuelven null', () => {
  const r = resolver([cat('c')], [forum('f', 'c')]);
  assert.deepEqual(r.forumAccess('f'), { allowed: true, listed: true });
  assert.deepEqual(r.categoryAccess('c'), { allowed: true, listed: true });
  assert.equal(r.forumAccess('nope'), null);
  assert.equal(r.categoryAccess('nope'), null);
});

test('acceso: privado y visible se ve en el listado pero no se puede entrar', () => {
  const r = resolver([cat('c')], [forum('f', 'c', { access: 'private' })]);
  assert.deepEqual(r.forumAccess('f'), { allowed: false, listed: true });
});

test('acceso: privado y secreto no se puede entrar ni aparece en listados', () => {
  const r = resolver([cat('c')], [forum('f', 'c', { access: 'private', visibility: 'secret' })]);
  assert.deepEqual(r.forumAccess('f'), { allowed: false, listed: false });
});

test('acceso: un grupo con regla que permite abre un foro privado, y negar gana a permitir entre grupos', () => {
  const forums = [forum('f', 'c', { access: 'private', visibility: 'secret' })];
  const allowed = resolver([cat('c')], forums, [rule('forum.read', true, { group: GROUP_A }, { forum: 'f' })]);
  assert.deepEqual(allowed.forumAccess('f'), { allowed: true, listed: true });

  const mixed = resolver([cat('c')], forums, [
    rule('forum.read', true, { group: GROUP_A }, { forum: 'f' }),
    rule('forum.read', false, { group: GROUP_B }, { forum: 'f' }),
  ]);
  assert.equal(mixed.forumAccess('f')!.allowed, false);
});

test('acceso: la regla de un usuario gana a las de sus grupos', () => {
  const forums = [forum('f', 'c', { access: 'private' })];
  const r = resolver([cat('c')], forums, [
    rule('forum.read', false, { group: GROUP_A }, { forum: 'f' }),
    rule('forum.read', true, { user: ME }, { forum: 'f' }),
  ]);
  assert.equal(r.forumAccess('f')!.allowed, true);
  const denied = resolver([cat('c')], [forum('f', 'c')], [
    rule('forum.read', true, { group: GROUP_A }, { forum: 'f' }),
    rule('forum.read', false, { user: ME }, { forum: 'f' }),
  ]);
  assert.equal(denied.forumAccess('f')!.allowed, false);
});

test('acceso: un público con regla que niega deja de ser accesible, y sigue en el listado si es visible', () => {
  const r = resolver([cat('c')], [forum('f', 'c')], [rule('forum.read', false, { user: ME }, { forum: 'f' })]);
  assert.deepEqual(r.forumAccess('f'), { allowed: false, listed: true });
});

test('acceso: una categoría privada deja fuera a sus foros aunque sean públicos, y estos no se listan', () => {
  const r = resolver([cat('c', 'private')], [forum('f', 'c')]);
  assert.deepEqual(r.categoryAccess('c'), { allowed: false, listed: true });
  assert.deepEqual(r.forumAccess('f'), { allowed: false, listed: false });
});

test('acceso: una regla en la categoría abre sus foros privados (hereda hacia abajo)', () => {
  const forums = [forum('f', 'c', { access: 'private' }), forum('sub', 'c', { parent: 'f', access: 'private' })];
  const categories = [cat('c', 'private')];
  const r = resolver(categories, forums, [rule('forum.read', true, { group: GROUP_A }, { category: 'c' })]);
  assert.equal(r.categoryAccess('c')!.allowed, true);
  assert.equal(r.forumAccess('f')!.allowed, true);
  assert.equal(r.forumAccess('sub')!.allowed, true);
});

test('acceso: se necesita pasar todos los niveles; abrir solo el subforo no basta', () => {
  const forums = [forum('f', 'c', { access: 'private' }), forum('sub', 'c', { parent: 'f', access: 'private' })];
  const r = resolver([cat('c')], forums, [rule('forum.read', true, { user: ME }, { forum: 'sub' })]);
  assert.equal(r.forumAccess('f')!.allowed, false);
  assert.equal(r.forumAccess('sub')!.allowed, false);
  assert.equal(r.forumAccess('sub')!.listed, false);
});

test('acceso: negar la lectura en una categoría bloquea todo lo de dentro, aunque un foro lo permita', () => {
  const r = resolver([cat('c')], [forum('f', 'c')], [
    rule('forum.read', false, { user: ME }, { category: 'c' }),
    rule('forum.read', true, { user: ME }, { forum: 'f' }),
  ]);
  assert.equal(r.categoryAccess('c')!.allowed, false);
  assert.deepEqual(r.forumAccess('f'), { allowed: false, listed: false });
});

test('acceso: la regla más cercana decide dentro de cada nivel (permitir en la categoría vence a negar en toda la comunidad)', () => {
  const r = resolver([cat('c')], [forum('f', 'c')], [
    rule('forum.read', false, { group: GROUP_A }),
    rule('forum.read', true, { group: GROUP_A }, { category: 'c' }),
  ]);
  assert.equal(r.forumAccess('f')!.allowed, true);
});

test('acceso: los administradores lo pasan todo', () => {
  const r = resolver(
    [cat('c', 'private', 'secret')],
    [forum('f', 'c', { access: 'private', visibility: 'secret' })],
    [rule('forum.read', false, { user: ME }, { forum: 'f' })],
    true,
  );
  assert.deepEqual(r.forumAccess('f'), { allowed: true, listed: true });
  assert.equal(r.can('groups.manage'), true);
  assert.equal(r.can('forum.delete', { forumId: 'f' }), true);
});

test('acceso: temas privados y secretos, y el autor siempre puede leer el suyo', () => {
  const r = resolver([cat('c')], [forum('f', 'c')]);
  const secret: TopicNode = { id: 't1', forumId: 'f', authorId: 'otro', access: 'private', visibility: 'secret' };
  const visible: TopicNode = { id: 't2', forumId: 'f', authorId: 'otro', access: 'private', visibility: 'visible' };
  const mine: TopicNode = { id: 't3', forumId: 'f', authorId: ME, access: 'private', visibility: 'secret' };
  const open: TopicNode = { id: 't4', forumId: 'f', authorId: 'otro', access: 'public', visibility: 'visible' };
  assert.deepEqual(r.topicAccess(secret), { allowed: false, listed: false });
  assert.deepEqual(r.topicAccess(visible), { allowed: false, listed: true });
  assert.deepEqual(r.topicAccess(mine), { allowed: true, listed: true });
  assert.deepEqual(r.topicAccess(open), { allowed: true, listed: true });

  const granted = resolver([cat('c')], [forum('f', 'c')], [rule('forum.read', true, { group: GROUP_A }, { topic: 't1' })]);
  assert.equal(granted.topicAccess(secret)!.allowed, true);
});

test('acceso: un tema dentro de un foro que no se puede leer no se lista', () => {
  const r = resolver([cat('c')], [forum('f', 'c', { access: 'private', visibility: 'secret' })]);
  const topic: TopicNode = { id: 't', forumId: 'f', authorId: 'otro', access: 'public', visibility: 'visible' };
  assert.deepEqual(r.topicAccess(topic), { allowed: false, listed: false });
  assert.equal(r.topicAccess({ ...topic, forumId: 'no-existe' }), null);
});

test('permisos: por defecto un miembro crea temas y responde, pero no modera ni gestiona', () => {
  const r = resolver([cat('c')], [forum('f', 'c')]);
  assert.equal(r.can('forum.create_topic', { forumId: 'f' }), true);
  assert.equal(r.can('forum.reply', { forumId: 'f' }), true);
  for (const permission of ['forum.lock', 'forum.delete', 'forum.create', 'category.create', 'category.delete', 'groups.manage', 'access.manage'] as const) {
    assert.equal(r.can(permission), false, permission);
    assert.equal(r.can(permission, { forumId: 'f' }), false, permission);
  }
  assert.equal(r.can('forum.reply', { forumId: 'desconocido' }), false);
});

test('permisos: una regla para toda la comunidad vale en todas partes y una más cercana la sobrescribe', () => {
  const r = resolver([cat('c')], [forum('f', 'c'), forum('g', 'c')], [
    rule('forum.lock', true, { group: GROUP_A }),
    rule('forum.lock', false, { group: GROUP_A }, { forum: 'g' }),
    rule('forum.create_topic', false, { group: GROUP_A }, { category: 'c' }),
    rule('forum.create_topic', true, { user: ME }, { forum: 'g' }),
  ]);
  assert.equal(r.can('forum.lock', { forumId: 'f' }), true);
  assert.equal(r.can('forum.lock', { forumId: 'g' }), false);
  assert.equal(r.can('forum.create_topic', { forumId: 'f' }), false);
  assert.equal(r.can('forum.create_topic', { forumId: 'g' }), true);
  assert.equal(r.can('groups.manage'), false);
});

test('permisos: un grupo «Diseño» edita la personalización sin publicar ni tocar la seguridad', () => {
  const r = resolver([cat('c')], [forum('f', 'c')], [rule('customization.edit', true, { group: GROUP_A })]);
  assert.equal(r.can('customization.edit'), true);
  assert.equal(r.can('customization.publish'), false);
  assert.equal(r.can('access.manage'), false);
  assert.equal(r.can('groups.manage'), false);
  assert.equal(r.can('profile_fields.manage'), false);
  for (const tool of ADMIN_TOOL_PERMISSIONS) assert.ok(COMMUNITY_ONLY_PERMISSIONS.has(tool), tool);
});

test('permisos: la herencia sigue la cadena de subforos y las reglas de tema mandan sobre las del foro', () => {
  const forums = [forum('f', 'c'), forum('sub', 'c', { parent: 'f' })];
  const topic: TopicNode = { id: 't', forumId: 'sub', authorId: 'x', access: 'public', visibility: 'visible' };
  const r = resolver([cat('c')], forums, [
    rule('forum.reply', false, { group: GROUP_A }, { forum: 'f' }),
    rule('forum.reply', true, { group: GROUP_A }, { topic: 't' }),
  ]);
  assert.equal(r.can('forum.reply', { forumId: 'sub' }), false);
  assert.equal(r.can('forum.reply', { topic }), true);
});

test('permisos: un ciclo en los datos no cuelga el resolutor', () => {
  const forums = [forum('a', 'c', { parent: 'b' }), forum('b', 'c', { parent: 'a' })];
  const r = resolver([cat('c')], forums);
  assert.equal(r.forumAccess('a')!.allowed, true);
  assert.equal(r.can('forum.reply', { forumId: 'a' }), true);
});

test('isPermission reconoce solo las claves conocidas', () => {
  assert.equal(isPermission('forum.read'), true);
  assert.equal(isPermission('forum.fly'), false);
});

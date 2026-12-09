import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadRootEnv } from '@goblins/core';
import { createCharacter } from './characters';
import { createCommunity } from './communities';
import { createCategory, createForum } from './forums';
import { addMembership } from './memberships';
import { setPostHidden } from './moderation';
import { SEARCH_MARK_END, SEARCH_MARK_START, searchCommunity, type SearchOptions } from './search';
import { createTempDatabase, type TempDatabase } from './testing';
import { createPost, createTopic, softDeletePost } from './topics';

loadRootEnv();

let temp: TempDatabase | undefined;
let skipReason: string | undefined;

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) {
    skipReason = created.skipReason;
    return;
  }
  temp = created.db;
});

after(async () => {
  await temp?.drop();
});

function skipIfNoDb(t: TestContext): boolean {
  if (!skipReason) return false;
  t.skip(skipReason);
  return true;
}

let counter = 0;

async function user(name: string): Promise<string> {
  const n = ++counter;
  const r = await temp!.pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`,
    [`buscar${n}@example.com`, name],
  );
  return r.rows[0]!.id;
}

/** Comunidad con dos foros, una persona y unos cuantos temas. */
async function fixture() {
  const n = ++counter;
  const created = await createCommunity(temp!.pool, { slug: `buscar-${n}`, name: `Buscar ${n}`, host: `buscar-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const ana = await user('Ana');
  const bruno = await user('Bruno');
  await addMembership(temp!.pool, communityId, ana);
  await addMembership(temp!.pool, communityId, bruno);
  const category = await createCategory(temp!.pool, communityId, { name: 'General' });
  const tavern = await createForum(temp!.pool, communityId, { categoryId: category.id, name: 'Taberna' });
  const library = await createForum(temp!.pool, communityId, { categoryId: category.id, name: 'Biblioteca' });
  assert.ok(tavern.ok && library.ok);
  const character = await createCharacter(temp!.pool, communityId, bruno, { name: 'Grimbold' });
  assert.ok(character.ok);

  const dragons = await createTopic(temp!.pool, communityId, {
    forumId: tavern.forum.id,
    authorId: ana,
    title: 'Los dragones del norte',
    body: '<p>Hablemos de <strong>dragones</strong> &amp; sus tesoros.</p>',
  });
  const recipes = await createTopic(temp!.pool, communityId, {
    forumId: library.forum.id,
    authorId: bruno,
    title: 'Recetas de taberna',
    body: '<p>Estofado de jabalí con castañas.</p>',
    characterId: character.character.id,
  });
  assert.ok(dragons.ok && recipes.ok);
  const reply = await createPost(temp!.pool, communityId, {
    topicId: recipes.topic.id,
    authorId: ana,
    body: '<p>Una vez cociné un dragón pequeño.</p>',
  });
  assert.ok(reply.ok);
  return { communityId, ana, bruno, tavern: tavern.forum.id, library: library.forum.id, dragons: dragons.topic, recipes: recipes.topic, reply: reply.post, characterId: character.character.id };
}

const base: Omit<SearchOptions, 'query' | 'kind'> = { order: 'relevancia', excludeTopicIds: [], forumIds: null, authorName: null, limit: 20, offset: 0 };

test('mensajes: encuentra por la raíz de la palabra, sin tildes ni etiquetas, y marca la coincidencia', async (t) => {
  if (skipIfNoDb(t)) return;
  const f = await fixture();
  const result = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragon', kind: 'mensajes' });
  assert.equal(result.kind, 'mensajes');
  if (result.kind !== 'mensajes') return;
  assert.equal(result.total, 2);
  assert.deepEqual(new Set(result.posts.map((post) => post.topicId)), new Set([f.dragons.id, f.recipes.id]));
  const first = result.posts.find((post) => post.topicId === f.dragons.id)!;
  assert.ok(first.excerpt.includes(`${SEARCH_MARK_START}dragones${SEARCH_MARK_END}`), first.excerpt);
  assert.ok(first.excerpt.includes('& sus tesoros'), 'las entidades se convierten en texto');
  assert.ok(!first.excerpt.includes('<'), 'sin etiquetas');
  assert.equal(first.forumName, 'Taberna');
});

test('temas: uno por tema, por título o por mensaje; titulos: solo el título', async (t) => {
  if (skipIfNoDb(t)) return;
  const f = await fixture();
  const topics = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragones', kind: 'temas' });
  assert.ok(topics.kind !== 'mensajes');
  assert.equal(topics.total, 2);
  const recipes = topics.topics.find((topic) => topic.id === f.recipes.id)!;
  assert.equal(recipes.matchPostId, f.reply.id);
  assert.ok(recipes.excerpt.includes(SEARCH_MARK_START));
  const dragons = topics.topics.find((topic) => topic.id === f.dragons.id)!;
  assert.ok(dragons.titleHighlight.includes(`${SEARCH_MARK_START}dragones${SEARCH_MARK_END}`));
  assert.equal(topics.topics[0]!.id, f.dragons.id, 'el título pesa más');

  const titles = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragones', kind: 'titulos' });
  assert.ok(titles.kind === 'titulos');
  assert.deepEqual(titles.topics.map((topic) => topic.id), [f.dragons.id]);
  assert.equal(titles.topics[0]!.excerpt, '');
});

test('filtros: foro, autor (cuenta o personaje) y temas excluidos', async (t) => {
  if (skipIfNoDb(t)) return;
  const f = await fixture();
  const inLibrary = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragón', kind: 'mensajes', forumIds: [f.library] });
  assert.ok(inLibrary.kind === 'mensajes');
  assert.deepEqual(inLibrary.posts.map((post) => post.id), [f.reply.id]);

  const byCharacter = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'estofado', kind: 'mensajes', authorName: 'grimbold' });
  assert.ok(byCharacter.kind === 'mensajes');
  assert.equal(byCharacter.posts.length, 1);
  assert.equal(byCharacter.posts[0]!.characterName, 'Grimbold');
  const byAna = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'estofado', kind: 'mensajes', authorName: 'Ana' });
  assert.ok(byAna.kind === 'mensajes');
  assert.equal(byAna.total, 0);
  const topicsByCharacter = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'recetas', kind: 'temas', authorName: 'Grimbold' });
  assert.ok(topicsByCharacter.kind === 'temas');
  assert.deepEqual(topicsByCharacter.topics.map((topic) => topic.id), [f.recipes.id]);

  const blocked = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragón', kind: 'temas', excludeTopicIds: [f.recipes.id] });
  assert.ok(blocked.kind === 'temas');
  assert.deepEqual(blocked.topics.map((topic) => topic.id), [f.dragons.id]);
});

test('sin mensajes borrados ni ocultos; frases, exclusiones, palabras vacías y paginación', async (t) => {
  if (skipIfNoDb(t)) return;
  const f = await fixture();
  await setPostHidden(temp!.pool, f.communityId, f.reply.id, true);
  const hidden = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'cociné', kind: 'mensajes' });
  assert.ok(hidden.kind === 'mensajes');
  assert.equal(hidden.total, 0);
  await setPostHidden(temp!.pool, f.communityId, f.reply.id, false);
  await softDeletePost(temp!.pool, f.communityId, f.reply.id);
  const deleted = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'cociné', kind: 'temas' });
  assert.ok(deleted.kind === 'temas');
  assert.equal(deleted.total, 0);

  const excluded = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragones -tesoros', kind: 'mensajes' });
  assert.ok(excluded.kind === 'mensajes');
  assert.equal(excluded.total, 0);
  const phrase = await searchCommunity(temp!.pool, f.communityId, { ...base, query: '"jabalí con castañas"', kind: 'mensajes' });
  assert.ok(phrase.kind === 'mensajes');
  assert.equal(phrase.total, 1);

  const stopwords = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'el de la', kind: 'mensajes' });
  assert.equal(stopwords.emptyQuery, true);
  assert.equal(stopwords.total, 0);

  const second = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragones OR estofado', kind: 'mensajes', limit: 1, offset: 1, order: 'recientes' });
  assert.ok(second.kind === 'mensajes');
  assert.equal(second.total, 2);
  assert.equal(second.posts.length, 1);
  assert.equal(second.posts[0]!.topicId, f.dragons.id, 'recientes: la más nueva primero');
  const beyond = await searchCommunity(temp!.pool, f.communityId, { ...base, query: 'dragones OR estofado', kind: 'mensajes', limit: 1, offset: 5 });
  assert.ok(beyond.kind === 'mensajes');
  assert.equal(beyond.total, 2);
  assert.equal(beyond.posts.length, 0);
});

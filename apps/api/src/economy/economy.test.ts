import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, holdLimit, listNotifications, rankFor, type TempDatabase } from '@goblins/database';
import type { Viewer } from '../forum/viewer';
import { ForumService } from '../forum/forum.service';
import { EconomyService } from './economy.service';

loadRootEnv();

test('economía: cuántos de un artículo puede tener cada miembro', () => {
  assert.equal(holdLimit({ stackable: false, perUserLimit: 5 }), 1);
  assert.equal(holdLimit({ stackable: true, perUserLimit: 3 }), 3);
  assert.equal(holdLimit({ stackable: true, perUserLimit: null }), Number.POSITIVE_INFINITY);
});

test('economía: el rango es el de mayor mínimo alcanzado', () => {
  const ranks = [
    { nombre: 'Veterano', minimo: 100 },
    { nombre: 'Aprendiz', minimo: 0 },
    { nombre: 'Héroe', minimo: 500 },
  ];
  assert.equal(rankFor(ranks, 0), 'Aprendiz');
  assert.equal(rankFor(ranks, 99), 'Aprendiz');
  assert.equal(rankFor(ranks, 100), 'Veterano');
  assert.equal(rankFor(ranks, 10_000), 'Héroe');
  assert.equal(rankFor([{ nombre: 'Alto', minimo: 10 }], 5), null);
  assert.equal(rankFor([], 5), null);
});

let temp: TempDatabase | undefined;
let skipReason: string | undefined;

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) skipReason = created.skipReason;
  else temp = created.db;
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

async function world() {
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `eco-${n}`, name: `Eco ${n}`, host: `eco-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (label: string, isAdmin: boolean): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(`INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [
      `${label}${n}@example.com`,
      `${label}${n}`,
    ]);
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  const forum = new ForumService(pool);
  const admin = await viewer('admin', true);
  const { category } = { category: await forum.createCategory(admin, { name: 'General' }) };
  const created2 = await forum.createForum(admin, { categoryId: category.id, name: 'Charla' });
  return {
    pool,
    forum,
    forumId: created2.id,
    economy: new EconomyService(pool),
    admin,
    ana: await viewer('ana', false),
    bea: await viewer('bea', false),
  };
}

const settings = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  currency: 'monedas',
  pointsPerTopic: 10,
  pointsPerReply: 5,
  dailyCap: null as number | null,
  minChars: 0,
  publicInventories: true,
  forumRules: [] as { forumId: string; pointsPerTopic: number | null; pointsPerReply: number | null }[],
  ...extra,
});

test('economía: puntos por publicar (una vez por mensaje, por foro, mínimo y máximo diario)', async (t) => {
  if (skipIfNoDb(t)) return;
  const { forum, forumId, economy, admin, ana } = await world();

  // Desactivada: publicar no da puntos.
  await forum.createTopic(ana, forumId, { title: 'Hola', body: 'Primer tema' });
  assert.equal((await economy.info(ana)).balance, 0);

  await assert.rejects(economy.saveSettings(ana, settings()), ForbiddenException);
  await economy.saveSettings(admin, settings());
  const { topic } = await forum.createTopic(ana, forumId, { title: 'Otro', body: 'Segundo tema' });
  await forum.createPost(ana, topic.id, { body: 'Una respuesta' });
  assert.equal((await economy.info(ana)).balance, 15);

  // Reglas por foro y mínimo de caracteres.
  await economy.saveSettings(admin, settings({ minChars: 20, forumRules: [{ forumId, pointsPerTopic: null, pointsPerReply: 50 }] }));
  await forum.createPost(ana, topic.id, { body: 'Corto' });
  assert.equal((await economy.info(ana)).balance, 15);
  await forum.createPost(ana, topic.id, { body: 'Esta respuesta es bastante larga' });
  assert.equal((await economy.info(ana)).balance, 65);

  // Máximo diario: ya lleva 65 hoy; con 70, la siguiente solo da 5.
  await economy.saveSettings(admin, settings({ dailyCap: 70 }));
  await forum.createPost(ana, topic.id, { body: 'Otra respuesta' });
  await forum.createPost(ana, topic.id, { body: 'Y otra más' });
  assert.equal((await economy.info(ana)).balance, 70);

  // Movimientos: los propios sí; los de otros, solo quien gestiona.
  const own = await economy.ledger(ana, { userId: ana.userId, limit: 50, offset: 0 });
  assert.equal(own.length, 4);
  assert.ok(own.every((entry) => entry.postId !== null));
  await assert.rejects(economy.ledger(ana, { userId: admin.userId, limit: 50, offset: 0 }), ForbiddenException);
  assert.equal((await economy.ledger(admin, { limit: 50, offset: 0 })).length, 4);
});

test('economía: ajustes de saldo, tienda, inventario, transferencias y uso', async (t) => {
  if (skipIfNoDb(t)) return;
  const { economy, admin, ana, bea } = await world();
  await economy.saveSettings(admin, settings());

  // Ajustes a mano: nunca en negativo.
  await assert.rejects(economy.adjust(ana, { userId: ana.userId, amount: 100, note: '' }), ForbiddenException);
  assert.equal((await economy.adjust(admin, { userId: ana.userId, amount: 100, note: 'Premio' })).balance, 100);
  await assert.rejects(economy.adjust(admin, { userId: ana.userId, amount: -101, note: '' }), BadRequestException);

  // Artículos.
  const base = { description: '', imageUrl: '', stock: null, perUserLimit: null, stackable: true, forSale: true, transferable: true, consumable: false, position: 0 };
  await assert.rejects(economy.createItem(ana, { ...base, name: 'Poción', price: 10 }), ForbiddenException);
  const potion = await economy.createItem(admin, { ...base, name: 'Poción', price: 10, stock: 3, consumable: true });
  const sword = await economy.createItem(admin, { ...base, name: 'Espada', price: 60, stackable: false });
  const secret = await economy.createItem(admin, { ...base, name: 'Llave', price: 0, forSale: false, transferable: false });

  // La tienda solo enseña lo que se vende (quien gestiona ve todo).
  assert.deepEqual((await economy.items(ana)).map((item) => item.name).sort(), ['Espada', 'Poción']);
  assert.equal((await economy.items(admin)).length, 3);

  // Comprar: saldo, existencias, límites.
  const bought = await economy.buy(ana, potion.id, 2);
  assert.equal(bought.balance, 80);
  assert.equal(bought.owned, 2);
  await assert.rejects(economy.buy(ana, potion.id, 2), ConflictException); // solo queda 1
  await economy.buy(ana, sword.id, 1);
  await assert.rejects(economy.buy(ana, sword.id, 1), BadRequestException); // no apilable
  await assert.rejects(economy.buy(bea, sword.id, 1), BadRequestException); // sin saldo
  await assert.rejects(economy.buy(ana, secret.id, 1), NotFoundException); // no se vende
  const inventory = await economy.inventory(ana, ana.userId);
  assert.equal(inventory.balance, 20);
  assert.deepEqual(inventory.items.map((item) => [item.name, item.quantity]).sort(), [['Espada', 1], ['Poción', 2]]);

  // Usar y dar.
  assert.equal((await economy.use(ana, { itemId: potion.id, note: '' })).quantity, 1);
  await assert.rejects(economy.use(ana, { itemId: sword.id, note: '' }), BadRequestException);
  assert.equal((await economy.transfer(ana, { itemId: sword.id, toUserId: bea.userId, quantity: 1, note: 'Regalo' })).quantity, 0);
  await assert.rejects(economy.transfer(ana, { itemId: sword.id, toUserId: bea.userId, quantity: 1, note: '' }), BadRequestException);
  await assert.rejects(economy.transfer(ana, { itemId: potion.id, toUserId: ana.userId, quantity: 1, note: '' }), BadRequestException);

  // Entregar y retirar a mano (lo no transferible no se puede dar entre miembros).
  await assert.rejects(economy.grant(ana, { userId: bea.userId, itemId: secret.id, quantity: 1, note: '' }), ForbiddenException);
  await economy.grant(admin, { userId: bea.userId, itemId: secret.id, quantity: 1, note: 'Por la misión' });
  await assert.rejects(economy.transfer(bea, { itemId: secret.id, toUserId: ana.userId, quantity: 1, note: '' }), BadRequestException);
  await assert.rejects(economy.grant(admin, { userId: bea.userId, itemId: sword.id, quantity: -2, note: '' }), BadRequestException);
  await economy.grant(admin, { userId: bea.userId, itemId: sword.id, quantity: -1, note: 'Rota' });
  assert.deepEqual((await economy.inventory(bea, bea.userId)).items.map((item) => item.name), ['Llave']);

  // Registro de movimientos.
  const kinds = (await economy.movements(admin, { limit: 50, offset: 0 })).map((movement) => movement.kind).sort();
  assert.deepEqual(kinds, ['compra', 'compra', 'entrega', 'envio', 'recibo', 'retirada', 'uso']);
  await assert.rejects(economy.movements(ana, { userId: bea.userId, limit: 50, offset: 0 }), ForbiddenException);

  // Un artículo que alguien tiene no se borra; uno que nadie tiene, sí.
  await assert.rejects(economy.deleteItem(admin, potion.id), ConflictException);
  await economy.grant(admin, { userId: ana.userId, itemId: potion.id, quantity: -1, note: '' });
  await economy.deleteItem(admin, potion.id);

  // Inventarios privados: cada uno ve el suyo; quien gestiona, todos.
  await economy.saveSettings(admin, settings({ publicInventories: false }));
  await assert.rejects(economy.inventory(ana, bea.userId), ForbiddenException);
  await assert.rejects(economy.ranking(ana), ForbiddenException);
  assert.equal((await economy.inventory(admin, bea.userId)).items.length, 1);

  // Desactivada: no se compra.
  await economy.saveSettings(admin, settings({ enabled: false }));
  await assert.rejects(economy.buy(ana, sword.id, 1), ForbiddenException);
});

test('economía: quitar puntos al borrar, rangos, clasificación y avisos de artículos', async (t) => {
  if (skipIfNoDb(t)) return;
  const { pool, forum, forumId, economy, admin, ana, bea } = await world();
  await economy.saveSettings(admin, settings({ ranks: [{ nombre: 'Aprendiz', minimo: 0 }, { nombre: 'Veterano', minimo: 15 }] }));
  await assert.rejects(
    economy.saveSettings(admin, settings({ ranks: [{ nombre: 'A', minimo: 5 }, { nombre: 'B', minimo: 5 }] })),
    BadRequestException,
  );

  // Ana gana 10 + 5; al borrar la respuesta pierde sus 5; al borrar el tema, el resto.
  const { topic } = await forum.createTopic(ana, forumId, { title: 'Puntos', body: 'Tema con puntos' });
  const reply = await forum.createPost(ana, topic.id, { body: 'Respuesta con puntos' });
  assert.equal((await economy.info(ana)).balance, 15);
  const ranking = await economy.ranking(ana);
  assert.equal(ranking.basis, 'ganados');
  assert.equal(ranking.entries[0]!.userId, ana.userId);
  assert.equal(ranking.entries[0]!.rank, 'Veterano');
  assert.equal(ranking.entries[0]!.position, 1);
  const profiles = (await forum.listPostPage(bea, topic.id, {})).profiles;
  assert.equal(profiles.users[ana.userId]!.rank, 'Veterano');

  await forum.deletePost(ana, reply.id);
  assert.equal((await economy.info(ana)).balance, 10);
  assert.equal((await economy.ranking(ana)).entries[0]!.rank, 'Aprendiz');
  const { topic: other } = await forum.createTopic(bea, forumId, { title: 'De Bea', body: 'Otro tema' });
  await forum.createPost(ana, other.id, { body: 'Ana responde' });
  assert.equal((await economy.info(ana)).balance, 15);
  await forum.deletePost(admin, (await forum.listPosts(admin, other.id, {}))[0]!.id);
  assert.equal((await economy.info(ana)).balance, 10);
  assert.equal((await economy.info(bea)).balance, 0);
  const kinds = (await economy.ledger(ana, { userId: ana.userId, limit: 50, offset: 0 })).map((entry) => entry.kind).sort();
  assert.deepEqual(kinds, ['anulacion', 'anulacion', 'respuesta', 'respuesta', 'tema']);

  // Sin «quitar al borrar», los puntos se quedan.
  await economy.saveSettings(admin, settings({ revokeOnDelete: false }));
  const last = await forum.createPost(ana, topic.id, { body: 'Esta se queda' });
  await forum.deletePost(ana, last.id);
  assert.equal((await economy.info(ana)).balance, 15);

  // Avisos: al recibir un artículo (entrega o regalo), no al retirarlo.
  const base = { description: '', imageUrl: '', stock: null, perUserLimit: null, stackable: true, forSale: true, transferable: true, consumable: false, position: 0 };
  const gem = await economy.createItem(admin, { ...base, name: 'Gema', price: 1 });
  await economy.grant(admin, { userId: ana.userId, itemId: gem.id, quantity: 2, note: 'Premio' });
  await economy.transfer(ana, { itemId: gem.id, toUserId: bea.userId, quantity: 1, note: '' });
  await economy.grant(admin, { userId: bea.userId, itemId: gem.id, quantity: -1, note: '' });
  const anaNotice = (await listNotifications(pool, ana.communityId, ana.userId)).filter((notice) => notice.kind === 'inventory');
  assert.equal(anaNotice.length, 1);
  assert.match(anaNotice[0]!.details, /Has recibido 2 × Gema\. Nota: Premio/);
  assert.equal(anaNotice[0]!.actorId, null);
  const beaNotice = (await listNotifications(pool, bea.communityId, bea.userId)).filter((notice) => notice.kind === 'inventory');
  assert.equal(beaNotice.length, 1);
  assert.equal(beaNotice[0]!.actorId, ana.userId);
});

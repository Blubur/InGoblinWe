import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addMembership, createCommunity, createTempDatabase, type TempDatabase } from '@goblins/database';
import type { Viewer } from '../forum/viewer';
import { EconomyService } from './economy.service';
import { WHEEL_EXAMPLE } from './wheel-example';
import { WheelService } from './wheel.service';

loadRootEnv();

test('ruleta: el ejemplo tiene 24 objetos (2, 10, 8, 2 y 2) sin nombres repetidos', () => {
  const count = (tier: string) => WHEEL_EXAMPLE.filter((prize) => prize.tier === tier).length;
  assert.deepEqual(['muy_buena', 'buena', 'regular', 'mala', 'muy_mala'].map(count), [2, 10, 8, 2, 2]);
  assert.equal(new Set(WHEEL_EXAMPLE.map((prize) => prize.item.name)).size, 24);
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

let counter = 0;

async function world(t: TestContext) {
  if (skipReason) {
    t.skip(skipReason);
    return undefined;
  }
  const pool = temp!.pool;
  const n = ++counter;
  const created = await createCommunity(pool, { slug: `rul-${n}`, name: `Ruleta ${n}`, host: `rul-${n}.test` });
  assert.ok(created.ok);
  const communityId = created.community.id;
  const viewer = async (label: string, isAdmin: boolean): Promise<Viewer> => {
    const r = await pool.query<{ id: string }>(`INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [
      `${label}${n}@ruleta.example.com`,
      `${label}${n}`,
    ]);
    await addMembership(pool, communityId, r.rows[0]!.id, isAdmin ? 'admin' : 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin };
  };
  const admin = await viewer('admin', true);
  const economy = new EconomyService(pool);
  const enableEconomy = (enabled: boolean) =>
    economy.saveSettings(admin, {
      enabled,
      currency: 'monedas',
      pointsPerTopic: 0,
      pointsPerReply: 0,
      dailyCap: null,
      minChars: 0,
      publicInventories: false,
      forumRules: [],
    });
  await enableEconomy(true);
  return { pool, economy, enableEconomy, admin, ana: await viewer('ana', false), bea: await viewer('bea', false), wheel: new WheelService(pool, () => 3) };
}

test('ruleta: un giro cada 24 horas y el artículo directo al inventario', async (t) => {
  const w = await world(t);
  if (!w) return;
  const { pool, economy, admin, ana, bea, wheel } = w;

  // Preparar: solo quien gestiona, y no se llena dos veces.
  await assert.rejects(wheel.fillExample(ana), ForbiddenException);
  const filled = await wheel.fillExample(admin);
  assert.equal(filled.slots.length, 24);
  assert.equal(filled.active, false);
  await assert.rejects(wheel.fillExample(admin), ConflictException);
  await assert.rejects(wheel.spin(ana), ForbiddenException); // sin activar
  assert.deepEqual((await wheel.info(ana)).slots, []);
  const slots = filled.slots.map(({ itemId, tier }) => ({ itemId, tier }));
  await assert.rejects(wheel.save(ana, { enabled: true, slots }), ForbiddenException);
  assert.equal((await wheel.save(admin, { enabled: true, slots })).active, true);

  // Girar: la casilla 3 y su artículo en el inventario, con su movimiento.
  const before = Date.now();
  const spun = await wheel.spin(ana);
  assert.equal(spun.index, 3);
  assert.equal(spun.slot.name, filled.slots[3]!.name);
  assert.ok(Math.abs(spun.nextSpinAt.getTime() - before - 24 * 3_600_000) < 60_000);
  assert.deepEqual((await economy.inventory(ana, ana.userId)).items.map((item) => [item.name, item.quantity]), [[spun.slot.name, 1]]);
  const [movement] = await economy.movements(ana, { limit: 5, offset: 0 });
  assert.equal(movement!.kind, 'entrega');
  assert.equal(movement!.note, 'Ruleta del día');

  // Otra vez, no. Bea sí, y ve el giro de Ana aunque los inventarios no sean públicos.
  await assert.rejects(wheel.spin(ana), ConflictException);
  assert.deepEqual((await wheel.info(ana)).nextSpinAt, spun.nextSpinAt);
  await wheel.spin(bea);
  assert.deepEqual((await wheel.info(bea)).spins.map((spin) => spin.userId), [bea.userId, ana.userId]);

  // A las 23 horas todavía no; a las 24, sí. El repetido se suma.
  const age = (hours: number) =>
    pool.query(`UPDATE wheel_spins SET created_at = now() - make_interval(hours => $2) WHERE user_id = $1`, [ana.userId, hours]);
  await age(23);
  await assert.rejects(wheel.spin(ana), ConflictException);
  await age(24);
  await wheel.spin(ana);
  assert.equal((await economy.inventory(ana, ana.userId)).items[0]!.quantity, 2);

  // Quien dirige lo retira al usarlo.
  await economy.grant(admin, { userId: ana.userId, itemId: spun.slot.itemId, quantity: -2, note: 'Usado' });
  assert.equal((await economy.inventory(ana, ana.userId)).items.length, 0);
});

test('ruleta: muchos giros a la vez de la misma persona dan un solo premio', async (t) => {
  const w = await world(t);
  if (!w) return;
  const { economy, admin, ana, wheel } = w;
  const { slots } = await wheel.fillExample(admin);
  await wheel.save(admin, { enabled: true, slots });
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => wheel.spin(ana)));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal((await economy.inventory(ana, ana.userId)).items[0]!.quantity, 1);
});

test('ruleta: casillas válidas, artículos borrados y economía desactivada', async (t) => {
  const w = await world(t);
  if (!w) return;
  const { economy, enableEconomy, admin, ana, wheel } = w;
  const base = { description: '', imageUrl: '', price: 0, stock: null, perUserLimit: null, stackable: true, forSale: false, transferable: true, consumable: false, position: 0 };
  const coin = await economy.createItem(admin, { ...base, name: 'Moneda' });
  const crown = await economy.createItem(admin, { ...base, name: 'Corona', stackable: false });
  const slot = (itemId: string) => ({ itemId, tier: 'buena' as const });
  await assert.rejects(wheel.save(admin, { enabled: true, slots: [slot(coin.id)] }), BadRequestException);
  await assert.rejects(wheel.save(admin, { enabled: true, slots: [slot(coin.id), slot(crown.id)] }), BadRequestException);
  await assert.rejects(wheel.save(admin, { enabled: true, slots: [slot(coin.id), slot('00000000-0000-4000-8000-000000000000')] }), NotFoundException);
  await wheel.save(admin, { enabled: true, slots: [slot(coin.id), slot(coin.id), slot(coin.id), slot(coin.id)] });

  await enableEconomy(false);
  assert.equal((await wheel.info(ana)).active, false);
  await assert.rejects(wheel.spin(ana), ForbiddenException);
  await enableEconomy(true);
  await wheel.spin(ana);

  // Al borrar el artículo se van sus casillas; el giro sigue en el registro con su nombre.
  await economy.grant(admin, { userId: ana.userId, itemId: coin.id, quantity: -1, note: '' });
  await economy.deleteItem(admin, coin.id);
  const info = await wheel.info(admin);
  assert.equal(info.slots.length, 0);
  assert.equal(info.spins[0]!.itemName, 'Moneda');
});

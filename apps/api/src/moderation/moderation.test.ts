import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { activeSanction, addMembership, createCommunity, createTempDatabase, setRule, type TempDatabase } from '@goblins/database';
import type { Viewer } from '../forum/viewer';
import { ForumService } from '../forum/forum.service';
import { ModerationService } from './moderation.service';

loadRootEnv();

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
  const created = await createCommunity(pool, { slug: `mod-${n}`, name: `Mod ${n}`, host: `mod-${n}.test` });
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
  const category = await forum.createCategory(admin, { name: 'General' });
  const general = await forum.createForum(admin, { categoryId: category.id, name: 'Charla' });
  const other = await forum.createForum(admin, { categoryId: category.id, name: 'Rol' });
  return { pool, communityId, forum, moderation: new ModerationService(pool), admin, general, other, ana: await viewer('ana', false), bea: await viewer('bea', false), mod: await viewer('mod', false) };
}

test('moderación: reportar, ver y cerrar reportes según quién modera qué foro', async (t) => {
  if (skipIfNoDb(t)) return;
  const { pool, communityId, forum, moderation, admin, general, other, ana, bea, mod } = await world();
  const { topic, post } = await forum.createTopic(ana, general.id, { title: 'Hola', body: 'Un mensaje de Ana' });
  const rol = await forum.createTopic(ana, other.id, { title: 'Rol', body: 'Otro mensaje' });

  // Reportar: no lo propio, solo motivos de la lista, una vez mientras esté abierto.
  await assert.rejects(moderation.report(ana, post.id, { reason: 'spam', comment: '' }), BadRequestException);
  await assert.rejects(moderation.report(bea, post.id, { reason: 'inventado', comment: '' }), BadRequestException);
  await moderation.report(bea, post.id, { reason: 'spam', comment: 'Publicidad' });
  await assert.rejects(moderation.report(bea, post.id, { reason: 'spam', comment: '' }), ConflictException);
  await moderation.report(bea, rol.post.id, { reason: 'ofensivo', comment: '' });

  // Un miembro normal no modera; un moderador del foro «Charla» ve solo los de ese foro.
  await assert.rejects(moderation.reports(bea, { limit: 50, offset: 0 }), ForbiddenException);
  assert.equal((await moderation.summary(bea)).canModerate, false);
  assert.ok((await setRule(pool, communityId, { userId: mod.userId, forumId: general.id, permission: 'forum.delete', allowed: true })).ok);
  const visible = await moderation.reports(mod, { status: 'abierto', limit: 50, offset: 0 });
  assert.deepEqual(visible.map((report) => report.topicId), [topic.id]);
  assert.equal(visible[0]!.excerpt, 'Un mensaje de Ana');
  assert.deepEqual(await moderation.summary(mod), { canModerate: true, canManage: false, openReports: 1 });
  assert.equal((await moderation.reports(admin, { status: 'abierto', limit: 50, offset: 0 })).length, 2);

  const rolReport = (await moderation.reports(admin, { status: 'abierto', limit: 50, offset: 0 })).find((report) => report.topicId === rol.topic.id)!;
  await assert.rejects(moderation.closeReport(mod, rolReport.id, { status: 'resuelto', note: '' }), ForbiddenException);
  const closed = await moderation.closeReport(mod, visible[0]!.id, { status: 'resuelto', note: 'Mensaje borrado' });
  assert.equal(closed.status, 'resuelto');
  await assert.rejects(moderation.closeReport(mod, visible[0]!.id, { status: 'descartado', note: '' }), ConflictException);

  // Borrar el mensaje de otra persona queda en el historial (y cerrar el reporte también).
  await forum.createPost(bea, topic.id, { body: 'Respuesta de Bea' });
  const posts = await forum.listPosts(admin, topic.id, {});
  await forum.deletePost(mod, posts[1]!.id);
  await forum.updateTopic(admin, topic.id, { isLocked: true });
  const actions = (await moderation.log(admin, { limit: 50, offset: 0 })).map((entry) => entry.action).sort();
  assert.deepEqual(actions, ['borrar_mensaje', 'cerrar_tema', 'resolver_reporte']);
  await assert.rejects(moderation.log(mod, { limit: 50, offset: 0 }), ForbiddenException);
});

test('moderación: sanciones y filtro de palabras', async (t) => {
  if (skipIfNoDb(t)) return;
  const { pool, communityId, forum, moderation, admin, general, ana, bea } = await world();

  // Sanciones: solo quien gestiona; no a administradores ni a uno mismo.
  await assert.rejects(moderation.sanction(bea, { userId: ana.userId, kind: 'silencio', reason: '', hours: 24 }), ForbiddenException);
  await assert.rejects(moderation.sanction(admin, { userId: admin.userId, kind: 'silencio', reason: '', hours: 24 }), BadRequestException);
  const silence = await moderation.sanction(admin, { userId: ana.userId, kind: 'silencio', reason: 'Insultos', hours: 24 });
  assert.equal((await activeSanction(pool, communityId, ana.userId))?.kind, 'silencio');
  await moderation.sanction(admin, { userId: bea.userId, kind: 'expulsion', reason: '', hours: null });
  assert.equal((await activeSanction(pool, communityId, bea.userId))?.expiresAt, null);
  assert.equal((await moderation.sanctions(admin, { activeOnly: true, limit: 50, offset: 0 })).length, 2);

  // Silenciada: no publica (el silencio llega en el Viewer desde la sesión).
  await assert.rejects(
    forum.createTopic({ ...ana, silenced: { until: silence.expiresAt?.toISOString() ?? null, reason: 'Insultos' } }, general.id, { title: 'x', body: 'y' }),
    ForbiddenException,
  );

  await moderation.revokeSanction(admin, silence.id);
  assert.equal(await activeSanction(pool, communityId, ana.userId), null);
  await assert.rejects(moderation.revokeSanction(admin, silence.id), NotFoundException);

  // Filtro de palabras: censura y bloqueo, en mensajes y títulos.
  await moderation.saveSettings(admin, {
    reportReasons: [{ clave: 'spam', etiqueta: 'Spam' }],
    wordFilter: [
      { palabra: 'tonto', accion: 'censurar' },
      { palabra: 'casino', accion: 'bloquear' },
    ],
  });
  const { topic, post } = await forum.createTopic(ana, general.id, { title: 'Eres tonto', body: '<p>Muy tonto</p>' });
  assert.equal(topic.title, 'Eres *****');
  assert.equal(post.body, '<p>Muy *****</p>');
  await assert.rejects(forum.createPost(ana, topic.id, { body: 'Ven al casino' }), BadRequestException);
  assert.deepEqual((await moderation.settings(ana)) as object, { reportReasons: [{ clave: 'spam', etiqueta: 'Spam' }] });

  const actions = (await moderation.log(admin, { limit: 50, offset: 0 })).map((entry) => entry.action).sort();
  assert.deepEqual(actions, ['ajustes', 'expulsar', 'levantar_silencio', 'silenciar']);
});

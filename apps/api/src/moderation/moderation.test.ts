import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import {
  activeSanction,
  addMembership,
  createCommunity,
  createConversation,
  createTempDatabase,
  listNotifications,
  setRule,
  type TempDatabase,
} from '@goblins/database';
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

test('moderación: ocultar mensajes, avisos, advertencias y reportes de perfiles y privados', async (t) => {
  if (skipIfNoDb(t)) return;
  const { pool, communityId, forum, moderation, admin, general, ana, bea, mod } = await world();
  const carla = await (async () => {
    const r = await pool.query<{ id: string }>(`INSERT INTO users (email, display_name, password_hash) VALUES ($1, 'carla', 'x') RETURNING id`, [
      `carla-${communityId}@example.com`,
    ]);
    await addMembership(pool, communityId, r.rows[0]!.id, 'member');
    return { communityId, userId: r.rows[0]!.id, isAdmin: false } satisfies Viewer;
  })();
  assert.ok((await setRule(pool, communityId, { userId: mod.userId, forumId: general.id, permission: 'forum.delete', allowed: true })).ok);
  await moderation.saveSettings(admin, {
    reportReasons: [{ clave: 'spam', etiqueta: 'Spam' }],
    wordFilter: [],
    autoHideThreshold: 2,
  });
  assert.equal((await moderation.settings(admin) as { notifyModerators: boolean }).notifyModerators, true);

  // Dos reportes de personas distintas ocultan el mensaje; el moderador del foro recibe avisos.
  const { topic } = await forum.createTopic(ana, general.id, { title: 'Oferta', body: 'Compra ya' });
  const reply = await forum.createPost(ana, topic.id, { body: 'Más publicidad' });
  await moderation.report(bea, reply.id, { reason: 'spam', comment: '' });
  const seen = async (who: Viewer) => (await forum.listPosts(who, topic.id, {})).find((post) => post.id === reply.id)!;
  assert.equal((await seen(bea)).hiddenAt, null);
  await moderation.report(carla, reply.id, { reason: 'spam', comment: '' });
  assert.ok((await seen(bea)).hiddenAt);
  assert.equal((await seen(bea)).body, '');
  assert.notEqual((await seen(ana)).body, '');
  assert.notEqual((await seen(mod)).body, '');
  assert.equal((await seen(mod)).canHide, true);
  assert.equal((await seen(bea)).canHide, undefined);
  const modNotices = await listNotifications(pool, communityId, mod.userId);
  assert.equal(modNotices.filter((notice) => notice.kind === 'report').length, 2);

  // Descartar los reportes abiertos vuelve a mostrarlo; ocultar y mostrar a mano.
  const open = (await moderation.reports(mod, { status: 'abierto', limit: 50, offset: 0 })).filter((report) => report.postId === reply.id);
  assert.equal(open.length, 2);
  await moderation.closeReport(mod, open[0]!.id, { status: 'descartado', note: '' });
  assert.ok((await seen(bea)).hiddenAt);
  await moderation.closeReport(mod, open[1]!.id, { status: 'descartado', note: '' });
  assert.equal((await seen(bea)).hiddenAt, null);
  await assert.rejects(moderation.setHidden(bea, reply.id, true), ForbiddenException);
  await moderation.setHidden(mod, reply.id, true);
  await assert.rejects(moderation.setHidden(mod, reply.id, true), ConflictException);
  await moderation.setHidden(mod, reply.id, false);

  // Perfiles: no el propio, una vez mientras esté abierto; solo lo atiende quien gestiona.
  await assert.rejects(moderation.reportProfile(bea, bea.userId, { reason: 'spam', comment: '' }), BadRequestException);
  await moderation.reportProfile(bea, ana.userId, { reason: 'spam', comment: 'Firma con enlaces' });
  await assert.rejects(moderation.reportProfile(bea, ana.userId, { reason: 'spam', comment: '' }), ConflictException);
  const profileReports = (await moderation.reports(admin, { status: 'abierto', limit: 50, offset: 0 })).filter((report) => report.targetKind === 'perfil');
  assert.equal(profileReports.length, 1);
  assert.equal(profileReports[0]!.reportedUserId, ana.userId);
  assert.equal((await moderation.reports(mod, { status: 'abierto', limit: 50, offset: 0 })).filter((report) => report.targetKind === 'perfil').length, 0);

  // Privados: solo quien participa, y no los propios.
  const conversation = await createConversation(pool, communityId, { createdBy: ana.userId, subject: 'Hola', participantIds: [bea.userId], body: '<p>Te vendo algo</p>' });
  assert.ok(conversation.ok);
  await assert.rejects(moderation.reportPrivateMessage(carla, conversation.messageId, { reason: 'spam', comment: '' }), NotFoundException);
  await assert.rejects(moderation.reportPrivateMessage(ana, conversation.messageId, { reason: 'spam', comment: '' }), BadRequestException);
  await moderation.reportPrivateMessage(bea, conversation.messageId, { reason: 'spam', comment: '' });
  const privateReport = (await moderation.reports(admin, { status: 'abierto', limit: 50, offset: 0 })).find((report) => report.targetKind === 'privado');
  assert.equal(privateReport?.excerpt, 'Te vendo algo');

  // Advertencias: sin efecto, no son «vigentes» y avisan a la persona.
  await moderation.sanction(admin, { userId: ana.userId, kind: 'advertencia', reason: 'Spam', hours: 24 });
  assert.equal(await activeSanction(pool, communityId, ana.userId), null);
  assert.equal((await moderation.sanctions(admin, { activeOnly: true, limit: 50, offset: 0 })).length, 0);
  const all = await moderation.sanctions(admin, { activeOnly: false, limit: 50, offset: 0 });
  assert.equal(all[0]!.kind, 'advertencia');
  assert.equal(all[0]!.expiresAt, null);
  const anaNotices = (await listNotifications(pool, communityId, ana.userId)).filter((notice) => notice.kind === 'moderation');
  assert.equal(anaNotices.length, 1);
  assert.match(anaNotices[0]!.details, /advertencia.*Spam/);

  const actions = (await moderation.log(admin, { limit: 100, offset: 0 })).map((entry) => entry.action);
  for (const action of ['ocultar_mensaje', 'mostrar_mensaje', 'advertir']) assert.ok(actions.includes(action), action);
});

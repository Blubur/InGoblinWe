import { after, before, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Response } from 'express';
import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { loadRootEnv } from '@goblins/core';
import { addBlock, createTempDatabase, enableTwoFactor, setCanCreateCommunities, startTwoFactorSetup, type Pool, type TempDatabase } from '@goblins/database';
import type { Tenant } from '../tenant/tenant';
import type { AuthRequest } from './auth';
import { createAuthMiddleware } from './auth.middleware';
import { AuthService, BLOCKED_LOGIN, BLOCKED_REGISTER_EMAIL, BLOCKED_REGISTER_IP, LOGIN_ALERT_THRESHOLD, maskEmail } from './auth.service';
import { Blocklist } from './blocklist';
import { PasswordHasher } from './password';
import { hashToken } from './tokens';
import { generateTotpSecret, hashRecoveryCode, totpCode, totpStep } from './totp';
import { TWO_FACTOR_INVALID, TWO_FACTOR_REQUIRED } from './two-factor';

loadRootEnv();

let temp: TempDatabase | undefined;
let skipReason: string | undefined;
let pool: Pool;
let service: AuthService;
let foroA: Tenant;
let foroB: Tenant;
const platform: Tenant = { kind: 'platform' };

before(async () => {
  const created = await createTempDatabase(process.env.DATABASE_URL);
  if (!created.db) {
    skipReason = created.skipReason;
    return;
  }
  temp = created.db;
  pool = temp.pool;
  service = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600 });
  const make = async (slug: string): Promise<Tenant> => {
    const r = await pool.query(`INSERT INTO communities (slug, name) VALUES ($1, $1) RETURNING id`, [slug]);
    return { kind: 'community', community: { id: r.rows[0].id, slug, name: slug, status: 'active' } };
  };
  foroA = await make('foro-a');
  foroB = await make('foro-b');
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
const newEmail = () => `user${++counter}@example.com`;
const PASSWORD = 'contraseña-segura-1';

const register = (tenant: Tenant, email: string, password = PASSWORD) =>
  service.register(tenant, { email, displayName: 'Persona', password });

async function rejectsWith(promise: Promise<unknown>, type: new (...args: never[]) => Error): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof type);
}

// ---------- Registro ----------

test('registrar crea usuario, membresía y sesión; el token no se guarda en claro', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { token, auth } = await register(foroA, email);
  assert.equal(auth.role, 'member');

  const user = await pool.query(`SELECT password_hash FROM users WHERE email = $1`, [email]);
  assert.match(user.rows[0].password_hash, /^\$argon2id\$/);
  assert.ok(!user.rows[0].password_hash.includes(PASSWORD));

  const stored = await pool.query(`SELECT token_hash FROM sessions WHERE user_id = $1`, [auth.userId]);
  assert.equal(stored.rows[0].token_hash, hashToken(token));
  assert.notEqual(stored.rows[0].token_hash, token);
});

test('registrar con un email existente y contraseña incorrecta falla sin dar pistas', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await rejectsWith(register(foroB, email, 'otra-contraseña-distinta'), ConflictException);
  const members = await pool.query(`SELECT count(*)::int AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1`, [email]);
  assert.equal(members.rows[0].n, 1);
});

test('la cuenta es global: con la contraseña correcta se une a otra comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const first = await register(foroA, email);
  const second = await register(foroB, email);
  assert.equal(second.auth.userId, first.auth.userId);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM users WHERE email = $1`, [email])).rows[0].n, 1);
});

test('registrarse dos veces en la misma comunidad da conflicto', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await rejectsWith(register(foroA, email), ConflictException);
});

test('registrar el mismo email a la vez deja una sola cuenta', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const results = await Promise.allSettled([register(foroA, email), register(foroA, email), register(foroB, email)]);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM users WHERE email = $1`, [email])).rows[0].n, 1);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
});

test('registro en el panel central: crea una cuenta global sin permiso de crear ni membresías', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { token, auth } = await register(platform, email);
  assert.equal(auth.role, 'user');
  assert.equal(auth.canCreateCommunities, false);
  const row = await pool.query(`SELECT id, can_create_communities, is_platform_owner FROM users WHERE email = $1`, [email]);
  assert.equal(row.rows[0].can_create_communities, false);
  assert.equal(row.rows[0].is_platform_owner, false);
  const memberships = await pool.query(`SELECT count(*)::int AS n FROM memberships WHERE user_id = $1`, [row.rows[0].id]);
  assert.equal(memberships.rows[0].n, 0);
  assert.equal((await service.resolve(platform, token))?.email, email);
});

test('registro en el panel central: un email ya existente no revela nada y no abre sesión', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(platform, email);
  // Misma contraseña: ya tiene cuenta, que inicie sesión.
  await rejectsWith(register(platform, email), ConflictException);
  // Contraseña ajena: mismo tipo de error, sin sesión.
  await rejectsWith(register(platform, email, 'otra-contraseña-larga-2'), ConflictException);
});

test('registro en el panel central: una cuenta de una comunidad no se registra de nuevo, pero entra con login', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await rejectsWith(register(platform, email), ConflictException);
  const { auth } = await service.login(platform, { email, password: PASSWORD });
  assert.equal(auth.role, 'user');
});

// ---------- Login ----------

test('login correcto abre sesión; incorrecto y usuario inexistente dan el mismo error', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  const ok = await service.login(foroA, { email, password: PASSWORD });
  assert.equal(ok.auth.email, email);

  const messages: string[] = [];
  for (const input of [
    { email, password: 'incorrecta-incorrecta' },
    { email: 'nadie@example.com', password: PASSWORD },
  ]) {
    await assert.rejects(service.login(foroA, input), (error: unknown) => {
      assert.ok(error instanceof UnauthorizedException);
      messages.push(error.message);
      return true;
    });
  }
  assert.equal(messages[0], messages[1]);
});

test('login: una cuenta desactivada no puede entrar', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await pool.query(`UPDATE users SET status = 'disabled' WHERE email = $1`, [email]);
  await rejectsWith(service.login(foroA, { email, password: PASSWORD }), UnauthorizedException);
});

test('login: quien no es miembro de la comunidad recibe 403', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await rejectsWith(service.login(foroB, { email, password: PASSWORD }), ForbiddenException);
});

test('panel central: el propietario entra como owner y puede crear siempre; el resto como user', async (t) => {
  if (skipIfNoDb(t)) return;
  const normal = newEmail();
  await register(foroA, normal);
  const asUser = await service.login(platform, { email: normal, password: PASSWORD });
  assert.equal(asUser.auth.role, 'user');
  assert.equal(asUser.auth.canCreateCommunities, false);

  const owner = newEmail();
  const hash = await new PasswordHasher({ memoryCost: 8, timeCost: 1 }).hash(PASSWORD);
  await pool.query(
    `INSERT INTO users (email, display_name, password_hash, is_platform_owner) VALUES ($1, 'Dueño', $2, true)`,
    [owner, hash],
  );
  const { auth } = await service.login(platform, { email: owner, password: PASSWORD });
  assert.equal(auth.role, 'owner');
  assert.equal(auth.canCreateCommunities, true);
});

test('panel central: una cuenta desactivada no entra', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(platform, email);
  await pool.query(`UPDATE users SET status = 'disabled' WHERE email = $1`, [email]);
  await rejectsWith(service.login(platform, { email, password: PASSWORD }), UnauthorizedException);
});

test('el permiso de crear comunidades se activa y se retira en caliente, sin volver a iniciar sesión', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { token, auth } = await register(platform, email);
  assert.equal((await service.resolve(platform, token))?.canCreateCommunities, false);

  assert.equal(await setCanCreateCommunities(pool, auth.userId, true), true);
  const enabled = await service.resolve(platform, token);
  assert.equal(enabled?.role, 'user');
  assert.equal(enabled?.canCreateCommunities, true);

  await setCanCreateCommunities(pool, auth.userId, false);
  assert.equal((await service.resolve(platform, token))?.canCreateCommunities, false);
});

test('el permiso de crear comunidades no se hereda dentro de una comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { auth } = await register(foroA, email);
  await setCanCreateCommunities(pool, auth.userId, true);
  const inCommunity = await service.login(foroA, { email, password: PASSWORD });
  assert.equal(inCommunity.auth.role, 'member');
  assert.equal(inCommunity.auth.canCreateCommunities, false);
});

test('la sesión del panel central de una cuenta normal no vale en ninguna comunidad, ni siendo miembro', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  const { token } = await service.login(platform, { email, password: PASSWORD });
  assert.ok(await service.resolve(platform, token));
  assert.equal(await service.resolve(foroA, token), null);
  assert.equal(await service.resolve(foroB, token), null);
});

// ---------- Sesiones y aislamiento ----------

test('una sesión vale en su comunidad y no en otra', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { token } = await register(foroA, email);
  assert.equal((await service.resolve(foroA, token))?.email, email);
  assert.equal(await service.resolve(foroB, token), null);
  assert.equal(await service.resolve(platform, token), null);
});

test('una sesión del panel central no vale en una comunidad', async (t) => {
  if (skipIfNoDb(t)) return;
  const owner = newEmail();
  const hash = await new PasswordHasher({ memoryCost: 8, timeCost: 1 }).hash(PASSWORD);
  const u = await pool.query(
    `INSERT INTO users (email, display_name, password_hash, is_platform_owner) VALUES ($1, 'Dueño', $2, true) RETURNING id`,
    [owner, hash],
  );
  await pool.query(`INSERT INTO memberships (community_id, user_id) VALUES ($1, $2)`, [(foroA as { community: { id: string } }).community.id, u.rows[0].id]);
  const { token } = await service.login(platform, { email: owner, password: PASSWORD });
  assert.ok(await service.resolve(platform, token));
  assert.equal(await service.resolve(foroA, token), null);
});

test('logout invalida la sesión', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token } = await register(foroA, newEmail());
  assert.ok(await service.resolve(foroA, token));
  await service.logout(token);
  assert.equal(await service.resolve(foroA, token), null);
});

test('una sesión caducada no vale', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token } = await register(foroA, newEmail());
  await pool.query(`UPDATE sessions SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE token_hash = $1`, [hashToken(token)]);
  assert.equal(await service.resolve(foroA, token), null);
});

test('si se quita la membresía o se desactiva la cuenta, la sesión deja de valer al instante', async (t) => {
  if (skipIfNoDb(t)) return;
  const a = await register(foroA, newEmail());
  await pool.query(`DELETE FROM memberships WHERE user_id = $1`, [a.auth.userId]);
  assert.equal(await service.resolve(foroA, a.token), null);

  const b = await register(foroA, newEmail());
  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [b.auth.userId]);
  assert.equal(await service.resolve(foroA, b.token), null);
});

test('un token inventado no resuelve nada', async (t) => {
  if (skipIfNoDb(t)) return;
  assert.equal(await service.resolve(foroA, 'token-inventado'), null);
});

// ---------- Middleware: CSRF y Origin ----------

interface Outcome {
  status?: number;
  body?: unknown;
  nextCalled: boolean;
  req: AuthRequest;
}

async function callMiddleware(
  tenant: Tenant,
  request: { method: string; host?: string; origin?: string; cookie?: string; csrf?: string; effectiveHost?: string },
): Promise<Outcome> {
  const middleware = createAuthMiddleware({ service, cookieName: 'goblins_session' });
  const headers: Record<string, string> = {};
  if (request.host) headers.host = request.host;
  if (request.origin) headers.origin = request.origin;
  if (request.cookie) headers.cookie = request.cookie;
  if (request.csrf) headers['x-csrf-token'] = request.csrf;
  const req = { method: request.method, headers, tenant, effectiveHost: request.effectiveHost } as unknown as AuthRequest;
  const out: Outcome = { nextCalled: false, req };
  const res = {
    status(code: number) {
      out.status = code;
      return this;
    },
    json(body: unknown) {
      out.body = body;
      return this;
    },
  } as unknown as Response;
  const next: NextFunction = () => {
    out.nextCalled = true;
  };
  await middleware(req, res, next);
  return out;
}

test('middleware: GET con sesión válida rellena req.auth', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token, auth } = await register(foroA, newEmail());
  const out = await callMiddleware(foroA, { method: 'GET', host: 'foro-a.localhost', cookie: `goblins_session=${token}` });
  assert.equal(out.nextCalled, true);
  assert.equal(out.req.auth?.userId, auth.userId);
});

test('middleware: sin cookie o con cookie falsa sigue como anónimo', async (t) => {
  if (skipIfNoDb(t)) return;
  for (const cookie of [undefined, 'goblins_session=falsa']) {
    const out = await callMiddleware(foroA, { method: 'GET', host: 'foro-a.localhost', cookie });
    assert.equal(out.nextCalled, true);
    assert.equal(out.req.auth, undefined);
  }
});

test('middleware: POST con sesión y sin token CSRF se rechaza', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token } = await register(foroA, newEmail());
  const out = await callMiddleware(foroA, { method: 'POST', host: 'foro-a.localhost', cookie: `goblins_session=${token}` });
  assert.equal(out.status, 403);
  assert.equal(out.nextCalled, false);
});

test('middleware: POST con token CSRF de otra sesión se rechaza', async (t) => {
  if (skipIfNoDb(t)) return;
  const mine = await register(foroA, newEmail());
  const other = await register(foroA, newEmail());
  const out = await callMiddleware(foroA, {
    method: 'POST',
    host: 'foro-a.localhost',
    cookie: `goblins_session=${mine.token}`,
    csrf: other.auth.csrfToken,
  });
  assert.equal(out.status, 403);
  assert.equal(out.nextCalled, false);
});

test('middleware: POST con sesión y token CSRF correcto pasa', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token, auth } = await register(foroA, newEmail());
  const out = await callMiddleware(foroA, {
    method: 'POST',
    host: 'foro-a.localhost',
    origin: 'http://foro-a.localhost:3000',
    cookie: `goblins_session=${token}`,
    csrf: auth.csrfToken,
  });
  assert.equal(out.nextCalled, true);
  assert.equal(out.req.auth?.userId, auth.userId);
});

test('middleware: POST desde un Origin ajeno se rechaza aunque el token CSRF sea correcto', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token, auth } = await register(foroA, newEmail());
  const out = await callMiddleware(foroA, {
    method: 'POST',
    host: 'foro-a.localhost',
    origin: 'https://evil.com',
    cookie: `goblins_session=${token}`,
    csrf: auth.csrfToken,
  });
  assert.equal(out.status, 403);
  assert.equal(out.nextCalled, false);
});

test('middleware: POST anónimo (login) desde un Origin ajeno se rechaza; sin Origin pasa', async (t) => {
  if (skipIfNoDb(t)) return;
  const evil = await callMiddleware(foroA, { method: 'POST', host: 'foro-a.localhost', origin: 'https://evil.com' });
  assert.equal(evil.status, 403);
  const none = await callMiddleware(foroA, { method: 'POST', host: 'foro-a.localhost' });
  assert.equal(none.nextCalled, true);
});

test('middleware: la cookie de otra comunidad no autentica', async (t) => {
  if (skipIfNoDb(t)) return;
  const { token } = await register(foroA, newEmail());
  const out = await callMiddleware(foroB, { method: 'GET', host: 'foro-b.localhost', cookie: `goblins_session=${token}` });
  assert.equal(out.nextCalled, true);
  assert.equal(out.req.auth, undefined);
});

test('quien es miembro de dos comunidades no puede usar la sesión de una en la otra', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const inA = await register(foroA, email);
  await register(foroB, email); // misma cuenta, miembro de ambas
  assert.ok(await service.resolve(foroA, inA.token));
  assert.equal(await service.resolve(foroB, inA.token), null);
});

test('middleware: el Origin se compara con el host efectivo (el reenviado por el proxy), no con el Host interno', async (t) => {
  if (skipIfNoDb(t)) return;
  const viaProxy = await callMiddleware(foroA, {
    method: 'POST',
    host: 'api.interna',
    effectiveHost: 'foro-a.localhost',
    origin: 'http://foro-a.localhost:3000',
  });
  assert.equal(viaProxy.nextCalled, true);

  const wrongOrigin = await callMiddleware(foroA, {
    method: 'POST',
    host: 'api.interna',
    effectiveHost: 'foro-a.localhost',
    origin: 'https://evil.com',
  });
  assert.equal(wrongOrigin.status, 403);

  // Sin host efectivo se sigue usando Host, como antes.
  const direct = await callMiddleware(foroA, { method: 'POST', host: 'api.interna', origin: 'http://foro-a.localhost:3000' });
  assert.equal(direct.status, 403);
});

// ---------- Verificación del correo ----------

test('verificación del correo: las cuentas nuevas la necesitan; el enlace vale una vez', async (t) => {
  if (skipIfNoDb(t)) return;
  const sent: { to: string; text: string }[] = [];
  const mailer = { enabled: true, send: async (message: { to: string; text: string }) => (sent.push(message), true) };
  const verifying = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), {
    sessionTtlSeconds: 3600,
    requireEmailVerification: true,
    mailer,
  });
  const email = newEmail();
  const { token, auth } = await verifying.register(foroA, { email, displayName: 'Nueva', password: PASSWORD }, { host: 'foro-a.test', communityName: 'Foro A' });
  assert.equal(auth.emailVerified, false);
  assert.equal(auth.mustVerifyEmail, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, email);
  const link = /http:\/\/foro-a\.test\/verificar\?token=(\S+)/.exec(sent[0]!.text);
  assert.ok(link, 'el correo lleva el enlace');

  // Un enlace inventado no vale; el bueno, una sola vez.
  await rejectsWith(verifying.verifyEmail('x'.repeat(43)), Error);
  await verifying.verifyEmail(decodeURIComponent(link[1]!));
  await rejectsWith(verifying.verifyEmail(decodeURIComponent(link[1]!)), Error);
  const after = await verifying.resolve(foroA, token);
  assert.equal(after?.emailVerified, true);
  assert.equal(after?.mustVerifyEmail, false);
  assert.equal(await verifying.sendVerification(auth.userId, { host: 'foro-a.test' }), 'already');

  // Un enlace para un correo que la cuenta ya cambió no vale.
  const other = newEmail();
  const second = await verifying.register(foroA, { email: other, displayName: 'Otra', password: PASSWORD }, { host: 'foro-a.test' });
  const oldLink = /token=(\S+)/.exec(sent.at(-1)!.text)![1]!;
  await pool.query(`UPDATE users SET email = $2 WHERE id = $1`, [second.auth.userId, `cambiado-${other}`]);
  await rejectsWith(verifying.verifyEmail(decodeURIComponent(oldLink)), Error);

  // Las cuentas de antes (o sin verificación) no lo necesitan.
  const plain = await register(foroA, newEmail());
  assert.equal(plain.auth.mustVerifyEmail, false);
});

// ---------- Restablecer la contraseña ----------

/** El envío de «he olvidado mi contraseña» va aparte: espera a que llegue al buzón de prueba. */
async function waitForMail(sent: unknown[], count: number): Promise<void> {
  for (let i = 0; i < 100 && sent.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sent.length, count, 'el correo debería haber salido');
}

test('restablecer la contraseña: el enlace llega, vale una vez, cierra las sesiones y la vieja deja de servir', async (t) => {
  if (skipIfNoDb(t)) return;
  const sent: { to: string; text: string }[] = [];
  const mailer = { enabled: true, send: async (message: { to: string; text: string }) => (sent.push(message), true) };
  const resets = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600, mailer });
  const email = newEmail();
  const first = await register(foroA, email);
  const second = await service.login(platform, { email, password: PASSWORD });
  await pool.query(`UPDATE users SET email_verified_at = NULL WHERE id = $1`, [first.auth.userId]);

  // Un correo sin cuenta responde igual y no envía nada.
  assert.equal(await resets.requestPasswordReset('nadie@example.com', { host: 'foro-a.test' }), 'sent');
  assert.equal(await resets.requestPasswordReset(email, { host: 'foro-a.test', communityName: 'Foro A' }), 'sent');
  await waitForMail(sent, 1);
  assert.equal(sent[0]!.to, email);
  const link = /http:\/\/foro-a\.test\/restablecer\?token=(\S+)/.exec(sent[0]!.text);
  assert.ok(link, 'el correo lleva el enlace al mismo sitio');
  const token = decodeURIComponent(link[1]!);
  const stored = await pool.query(`SELECT token_hash, requested_by FROM password_resets WHERE user_id = $1`, [first.auth.userId]);
  assert.equal(stored.rows[0].token_hash, hashToken(token), 'solo se guarda el hash');
  assert.equal(stored.rows[0].requested_by, null);

  const NEW = 'otra-contraseña-segura-2';
  await rejectsWith(resets.resetPassword('x'.repeat(43), NEW), Error);
  await resets.resetPassword(token, NEW);
  await rejectsWith(resets.resetPassword(token, 'una-tercera-contraseña-3'), Error);

  // Todas las sesiones cerradas, la contraseña vieja ya no vale, la nueva sí, y el correo queda confirmado.
  assert.equal(await resets.resolve(foroA, first.token), null);
  assert.equal(await resets.resolve(platform, second.token), null);
  await rejectsWith(service.login(foroA, { email, password: PASSWORD }), UnauthorizedException);
  await service.login(foroA, { email, password: NEW });
  const user = await pool.query(`SELECT email_verified_at FROM users WHERE id = $1`, [first.auth.userId]);
  assert.notEqual(user.rows[0].email_verified_at, null);
});

test('restablecer la contraseña: un enlace caducado o de otro correo no vale; usar uno anula los demás', async (t) => {
  if (skipIfNoDb(t)) return;
  const sent: { to: string; text: string }[] = [];
  const mailer = { enabled: true, send: async (message: { to: string; text: string }) => (sent.push(message), true) };
  const resets = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600, mailer });
  const email = newEmail();
  const { auth } = await register(foroA, email);
  const tokenOf = (i: number) => decodeURIComponent(/token=(\S+)/.exec(sent[i]!.text)![1]!);

  // Dos enlaces pedidos: usar el segundo anula el primero.
  assert.equal(await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId), 'sent');
  assert.equal(await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId), 'sent');
  const requested = await pool.query(`SELECT requested_by FROM password_resets WHERE user_id = $1 LIMIT 1`, [auth.userId]);
  assert.equal(requested.rows[0].requested_by, auth.userId);
  await resets.resetPassword(tokenOf(1), 'contraseña-nueva-segura-4');
  await rejectsWith(resets.resetPassword(tokenOf(0), 'contraseña-nueva-segura-5'), Error);

  // Caducado.
  await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId);
  await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`, [hashToken(tokenOf(2))]);
  await assert.rejects(resets.resetPassword(tokenOf(2), 'contraseña-nueva-segura-6'), /caducado/);

  // La cuenta cambió de correo después de pedirlo.
  await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId);
  await pool.query(`UPDATE users SET email = $2 WHERE id = $1`, [auth.userId, newEmail()]);
  await assert.rejects(resets.resetPassword(tokenOf(3), 'contraseña-nueva-segura-7'), /otro correo/);

  // Cuenta suspendida: ni se envía ni vale lo pendiente.
  await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId);
  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [auth.userId]);
  assert.equal(await resets.sendPasswordResetFor(auth.userId, { host: 'panel.test' }, auth.userId), 'not_found');
  await rejectsWith(resets.resetPassword(tokenOf(4), 'contraseña-nueva-segura-8'), Error);
});

test('restablecer la contraseña: sin correo configurado responde «unavailable» y no guarda nada', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { auth } = await register(foroA, email);
  assert.equal(await service.requestPasswordReset(email, { host: 'foro-a.test' }), 'unavailable');
  assert.equal(await service.sendPasswordResetFor(auth.userId, { host: 'foro-a.test' }, auth.userId), 'unavailable');
  const count = await pool.query(`SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1`, [auth.userId]);
  assert.equal(count.rows[0].n, 0);
});

// ---------- Verificación en dos pasos ----------

/** El código (code) que la API devuelve en el 401 para que la web pida el código. */
function twoFactorCode(error: unknown): string | undefined {
  const response = (error as { getResponse?: () => unknown }).getResponse?.();
  return typeof response === 'object' && response !== null ? (response as { code?: string }).code : undefined;
}

test('dos pasos: entrar pide el código; uno no vale dos veces; los de recuperación se gastan', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  const { auth } = await register(foroA, email);
  const secret = generateTotpSecret();
  assert.ok(await startTwoFactorSetup(pool, auth.userId, secret));
  // A medio configurar todavía no se pide nada.
  await service.login(foroA, { email, password: PASSWORD });
  const recovery = ['abcd-efgh', 'ijkl-mnop'];
  assert.ok(await enableTwoFactor(pool, auth.userId, { step: 0, recoveryCodeHashes: recovery.map(hashRecoveryCode) }));

  // Sin código: 401 con code para que la web lo pida. La contraseña mal sigue dando el error de siempre.
  await assert.rejects(service.login(foroA, { email, password: PASSWORD }), (e) => e instanceof UnauthorizedException && twoFactorCode(e) === TWO_FACTOR_REQUIRED);
  await assert.rejects(service.login(foroA, { email, password: 'otra-cosa-123', code: '000000' }), (e) => e instanceof UnauthorizedException && twoFactorCode(e) === undefined);
  await assert.rejects(service.login(foroA, { email, password: PASSWORD, code: '000000' }), (e) => twoFactorCode(e) === TWO_FACTOR_INVALID);

  const code = totpCode(secret, totpStep(Date.now()));
  await service.login(foroA, { email, password: PASSWORD, code });
  await assert.rejects(service.login(platform, { email, password: PASSWORD, code }), (e) => twoFactorCode(e) === TWO_FACTOR_INVALID, 'el mismo código no vale otra vez');

  // Código de recuperación (da igual cómo se escriba), una sola vez.
  await service.login(platform, { email, password: PASSWORD, code: 'ABCD EFGH' });
  await assert.rejects(service.login(platform, { email, password: PASSWORD, code: 'abcd-efgh' }), (e) => twoFactorCode(e) === TWO_FACTOR_INVALID);

  // Unirse a otra comunidad con la cuenta existente también pide el código.
  await assert.rejects(service.register(foroB, { email, displayName: 'X', password: PASSWORD }), (e) => twoFactorCode(e) === TWO_FACTOR_REQUIRED);
  const joined = await service.register(foroB, { email, displayName: 'X', password: PASSWORD, code: 'ijkl-mnop' });
  assert.equal(joined.auth.role, 'member');
});

// ---------- Lista negra e intentos fallidos ----------

const failuresOf = async (email: string) =>
  (await pool.query(`SELECT reason, ip, community_id FROM login_failures WHERE email = $1 ORDER BY id`, [email])).rows as {
    reason: string;
    ip: string;
    community_id: string | null;
  }[];

test('intentos fallidos: se anotan con su motivo, su IP y la comunidad; los correctos no', async (t) => {
  if (skipIfNoDb(t)) return;
  const email = newEmail();
  await register(foroA, email);
  await service.login(foroA, { email, password: PASSWORD }, { ip: '198.51.100.1' });
  await rejectsWith(service.login(foroA, { email, password: 'no-es-esta-1' }, { ip: '198.51.100.2' }), UnauthorizedException);
  await rejectsWith(service.login(platform, { email, password: 'no-es-esta-1' }), UnauthorizedException);
  const ghost = newEmail();
  await rejectsWith(service.login(foroA, { email: ghost, password: PASSWORD }, { ip: '198.51.100.3' }), UnauthorizedException);
  assert.deepEqual(await failuresOf(email), [
    { reason: 'password', ip: '198.51.100.2', community_id: foroA.kind === 'community' ? foroA.community.id : null },
    { reason: 'password', ip: '', community_id: null },
  ]);
  assert.deepEqual((await failuresOf(ghost)).map((f) => f.reason), ['unknown']);

  // Cuenta suspendida con la contraseña buena: motivo «disabled».
  const disabled = newEmail();
  await register(foroA, disabled);
  await pool.query(`UPDATE users SET status = 'disabled' WHERE email = $1`, [disabled]);
  await rejectsWith(service.login(foroA, { email: disabled, password: PASSWORD }), UnauthorizedException);
  assert.deepEqual((await failuresOf(disabled)).map((f) => f.reason), ['disabled']);
});

test('lista negra: una IP o un correo bloqueados no se registran ni entran; la cuenta propietaria sí', async (t) => {
  if (skipIfNoDb(t)) return;
  const blocklist = new Blocklist(pool, 0);
  const guarded = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600, blocklist });
  const owner = (await pool.query(`INSERT INTO users (email, display_name, password_hash, is_platform_owner) VALUES ('dueno-bl@example.com', 'Dueño', $1, true) RETURNING id`, [
    await new PasswordHasher({ memoryCost: 8, timeCost: 1 }).hash(PASSWORD),
  ])).rows[0].id as string;
  const member = newEmail();
  await register(foroA, member);
  await addBlock(pool, { kind: 'ip', value: '203.0.113.0/24', reason: 'spam', createdBy: owner, expiresInDays: null });
  await addBlock(pool, { kind: 'email', value: '@basura.test', reason: '', createdBy: owner, expiresInDays: null });

  const forbidden = (message: string) => (e: unknown) => e instanceof ForbiddenException && (e as Error).message === message;
  const fromBlocked = { ip: '::ffff:203.0.113.50' };

  // Registro: por IP o por correo, con el mensaje que corresponde.
  await assert.rejects(guarded.register(foroA, { email: newEmail(), displayName: 'X', password: PASSWORD }, undefined, fromBlocked), forbidden(BLOCKED_REGISTER_IP));
  await assert.rejects(guarded.register(foroA, { email: 'quien@mail.basura.test', displayName: 'X', password: PASSWORD }), forbidden(BLOCKED_REGISTER_EMAIL));
  await assert.rejects(guarded.register(foroB, { email: member, displayName: 'X', password: PASSWORD }, undefined, fromBlocked), forbidden(BLOCKED_REGISTER_IP));
  assert.equal((await pool.query(`SELECT 1 FROM users WHERE email = 'quien@mail.basura.test'`)).rowCount, 0);

  // Inicio de sesión: desde la IP bloqueada no entra ni con la contraseña buena (y el intento queda anotado).
  await assert.rejects(guarded.login(foroA, { email: member, password: PASSWORD }, fromBlocked), forbidden(BLOCKED_LOGIN));
  await assert.rejects(guarded.login(foroA, { email: newEmail(), password: PASSWORD }, fromBlocked), forbidden(BLOCKED_LOGIN));
  assert.deepEqual((await failuresOf(member)).map((f) => f.reason), ['blocked']);
  await guarded.login(foroA, { email: member, password: PASSWORD }, { ip: '203.0.114.1' });

  // La cuenta propietaria entra desde la IP bloqueada (con su contraseña; sin ella, no).
  const { auth } = await guarded.login(platform, { email: 'dueno-bl@example.com', password: PASSWORD }, fromBlocked);
  assert.equal(auth.role, 'owner');
  await assert.rejects(guarded.login(platform, { email: 'dueno-bl@example.com', password: 'no-es-esta-1' }, fromBlocked), forbidden(BLOCKED_LOGIN));

  // Una entrada caducada ya no bloquea.
  await pool.query(`UPDATE platform_blocklist SET expires_at = now() - interval '1 minute' WHERE value = '203.0.113.0/24'`);
  await guarded.login(foroA, { email: member, password: PASSWORD }, fromBlocked);

  // «He olvidado mi contraseña» a un correo bloqueado: responde igual y no envía nada.
  const sent: unknown[] = [];
  const mailer = { enabled: true, send: async (message: unknown) => (sent.push(message), true) };
  const withMail = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600, blocklist, mailer });
  await pool.query(`UPDATE users SET email = 'antes@basura.test' WHERE email = $1`, [member]);
  assert.equal(await withMail.requestPasswordReset('antes@basura.test', { host: 'foro-a.test' }), 'sent');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sent.length, 0);
});

test('intentos fallidos: tras varios seguidos se avisa a la cuenta por correo, una sola vez', async (t) => {
  if (skipIfNoDb(t)) return;
  const sent: { to: string; text: string }[] = [];
  const mailer = { enabled: true, send: async (message: { to: string; text: string }) => (sent.push(message), true) };
  const alerting = new AuthService(pool, new PasswordHasher({ memoryCost: 8, timeCost: 1 }), { sessionTtlSeconds: 3600, mailer });
  const email = newEmail();
  await register(foroA, email);
  for (let i = 1; i < LOGIN_ALERT_THRESHOLD; i++) {
    await rejectsWith(alerting.login(foroA, { email, password: `mal-${i}-contraseña` }), UnauthorizedException);
  }
  await alerting.settleAlerts();
  assert.equal(sent.length, 0, 'todavía no');
  await rejectsWith(alerting.login(foroA, { email, password: 'otra-mal-contraseña' }), UnauthorizedException);
  await alerting.settleAlerts();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, email);
  assert.match(sent[0]!.text, new RegExp(`${LOGIN_ALERT_THRESHOLD} intentos fallidos`));
  assert.match(sent[0]!.text, /foro-a/);
  // Más intentos en seguida no mandan otro correo.
  for (let i = 0; i < 3; i++) await rejectsWith(alerting.login(platform, { email, password: 'sigue-mal-123' }), UnauthorizedException);
  await alerting.settleAlerts();
  assert.equal(sent.length, 1);
  // Los intentos contra correos sin cuenta no avisan a nadie.
  const ghost = newEmail();
  for (let i = 0; i < LOGIN_ALERT_THRESHOLD + 1; i++) await rejectsWith(alerting.login(foroA, { email: ghost, password: 'x-123456789' }), UnauthorizedException);
  await alerting.settleAlerts();
  assert.equal(sent.length, 1);
});

test('maskEmail: deja la primera letra y el dominio', () => {
  assert.equal(maskEmail('nombre@dominio.com'), 'n•••@dominio.com');
  assert.equal(maskEmail('raro'), 'raro');
});

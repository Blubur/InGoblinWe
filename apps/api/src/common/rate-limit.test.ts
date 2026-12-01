import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, TooManyRequestsException } from './rate-limit';
import { createMailer, emailVerificationRequired, escapeMailHtml, LogMailer, NoMailer, ResendMailer } from '../mail/mailer';
import { clientIp } from '../auth/tenant-ip';

/** Redis falso: SET NX EX, INCR y TTL, con un reloj que se puede adelantar. */
function fakeRedis() {
  const store = new Map<string, { value: number; expires: number }>();
  let now = 0;
  const live = (key: string) => {
    const entry = store.get(key);
    if (entry && entry.expires <= now) store.delete(key);
    return store.get(key);
  };
  const redis = {
    multi() {
      const ops: (() => [null, unknown])[] = [];
      const chain = {
        set(key: string, value: number, _ex: 'EX', seconds: number, _nx: 'NX') {
          ops.push(() => {
            if (!live(key)) store.set(key, { value, expires: now + seconds });
            return [null, 'OK'];
          });
          return chain;
        },
        incr(key: string) {
          ops.push(() => {
            const entry = live(key) ?? { value: 0, expires: Infinity };
            entry.value++;
            store.set(key, entry);
            return [null, entry.value];
          });
          return chain;
        },
        ttl(key: string) {
          ops.push(() => [null, Math.ceil((live(key)!.expires - now))]);
          return chain;
        },
        async exec() {
          return ops.map((op) => op());
        },
      };
      return chain;
    },
  };
  return { redis, advance: (seconds: number) => (now += seconds) };
}

test('límites: deja pasar hasta el límite y luego responde 429 con cuánto esperar', async () => {
  const { redis, advance } = fakeRedis();
  const limiter = new RateLimiter(redis as never);
  const rule = { limit: 3, windowSeconds: 60 };
  for (let i = 0; i < 3; i++) await limiter.hit('a', rule);
  await assert.rejects(limiter.hit('a', rule), (error: unknown) => {
    assert.ok(error instanceof TooManyRequestsException);
    assert.equal(error.getStatus(), 429);
    assert.match(JSON.stringify(error.getResponse()), /Espera 60 segundos/);
    return true;
  });
  await limiter.hit('b', rule); // otra clave, otro contador
  advance(61);
  await limiter.hit('a', rule); // nueva ventana
});

test('límites: sin Redis, o si falla, no bloquea', async () => {
  await new RateLimiter(null).hit('x', { limit: 0, windowSeconds: 1 });
  const chain: Record<string, unknown> = {};
  Object.assign(chain, { set: () => chain, incr: () => chain, ttl: () => chain, exec: async () => Promise.reject(new Error('caído')) });
  await new RateLimiter({ multi: () => chain } as never).hit('x', { limit: 0, windowSeconds: 1 });
});

test('correo: qué se usa según la configuración y cuándo se pide verificar', () => {
  const base = { NODE_ENV: 'production', EMAIL_VERIFICATION: 'auto' } as never as Parameters<typeof createMailer>[0];
  assert.ok(createMailer(base) instanceof NoMailer);
  assert.ok(createMailer({ ...base, NODE_ENV: 'development' }) instanceof LogMailer);
  assert.ok(createMailer({ ...base, RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' }) instanceof ResendMailer);
  assert.equal(emailVerificationRequired(base, new NoMailer()), false);
  assert.equal(emailVerificationRequired(base, new LogMailer()), true);
  assert.equal(emailVerificationRequired({ ...base, EMAIL_VERIFICATION: 'off' }, new LogMailer()), false);
  assert.equal(emailVerificationRequired({ ...base, EMAIL_VERIFICATION: 'required' }, new NoMailer()), true);
  assert.equal(escapeMailHtml('<a href="x">'), '&#60;a href=&#34;x&#34;&#62;');
});

test('IP de quien llama: la del proxy solo con el secreto', () => {
  const secret = 'x'.repeat(32);
  assert.equal(clientIp({ 'x-goblins-client-ip': '1.2.3.4', 'x-goblins-proxy-secret': secret }, '10.0.0.1', secret), '1.2.3.4');
  assert.equal(clientIp({ 'x-goblins-client-ip': '1.2.3.4', 'x-goblins-proxy-secret': 'otro' }, '10.0.0.1', secret), '10.0.0.1');
  assert.equal(clientIp({ 'x-goblins-client-ip': '1.2.3.4' }, '10.0.0.1', undefined), '10.0.0.1');
});

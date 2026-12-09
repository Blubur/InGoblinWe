import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

/** Cuántas veces (limit) en cuánto tiempo (windowSeconds). */
export interface Limit {
  limit: number;
  windowSeconds: number;
}

/** Límites de la plataforma (§20): por persona o por dirección IP. */
export const LIMITS = {
  loginPerIp: { limit: 30, windowSeconds: 15 * 60 },
  loginPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  registerPerIp: { limit: 10, windowSeconds: 60 * 60 },
  verifyPerIp: { limit: 30, windowSeconds: 60 * 60 },
  resendVerification: { limit: 3, windowSeconds: 60 * 60 },
  passwordResetPerIp: { limit: 10, windowSeconds: 60 * 60 },
  passwordResetPerEmail: { limit: 3, windowSeconds: 60 * 60 },
  accountChanges: { limit: 10, windowSeconds: 60 * 60 },
  topics: { limit: 10, windowSeconds: 10 * 60 },
  posts: { limit: 20, windowSeconds: 60 },
  privateMessages: { limit: 20, windowSeconds: 60 },
  purchases: { limit: 30, windowSeconds: 60 },
  inventory: { limit: 30, windowSeconds: 60 },
  extensionData: { limit: 120, windowSeconds: 60 },
  reports: { limit: 10, windowSeconds: 10 * 60 },
  libraryPublish: { limit: 10, windowSeconds: 60 * 60 },
  searches: { limit: 30, windowSeconds: 60 },
} satisfies Record<string, Limit>;

export class TooManyRequestsException extends HttpException {
  constructor(retryAfterSeconds: number) {
    const wait =
      retryAfterSeconds >= 120 ? `${Math.ceil(retryAfterSeconds / 60)} minutos` : retryAfterSeconds > 60 ? 'un par de minutos' : `${Math.max(1, retryAfterSeconds)} segundos`;
    super({ statusCode: 429, message: `Demasiados intentos seguidos. Espera ${wait} y vuelve a probar.`, retryAfter: retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/**
 * Contador por ventanas fijas en Redis: INCR y EXPIRE. Si Redis no responde, deja pasar (mejor un
 * foro sin límites un rato que un foro caído) y lo avisa en el log.
 */
export class RateLimiter {
  private readonly logger = new Logger('Límites');
  private lastWarning = 0;

  constructor(private readonly redis: Pick<Redis, 'multi'> | null) {}

  /** Cuenta un intento; si se pasa del límite, lanza 429 con cuánto esperar. */
  async hit(key: string, rule: Limit): Promise<void> {
    if (!this.redis) return;
    const name = `goblins:limite:${key}`;
    let count: number;
    let ttl: number;
    try {
      // SET … NX EX crea el contador con su caducidad solo la primera vez (vale en cualquier Redis).
      const results = await this.redis.multi().set(name, 0, 'EX', rule.windowSeconds, 'NX').incr(name).ttl(name).exec();
      count = Number(results?.[1]?.[1] ?? 0);
      ttl = Number(results?.[2]?.[1] ?? rule.windowSeconds);
    } catch (error) {
      const now = Date.now();
      if (now - this.lastWarning > 60_000) {
        this.lastWarning = now;
        this.logger.warn(`Redis no responde: los límites de intentos no se aplican (${error instanceof Error ? error.name : 'error'})`);
      }
      return;
    }
    if (count > rule.limit) throw new TooManyRequestsException(ttl > 0 ? ttl : rule.windowSeconds);
  }
}

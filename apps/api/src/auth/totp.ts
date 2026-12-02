import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Códigos de un solo uso por tiempo (TOTP, RFC 6238): los de Google Authenticator, Aegis,
 * 1Password… HMAC-SHA1, 6 cifras y pasos de 30 segundos, que es lo que todas las apps entienden.
 * Sin dependencias: solo node:crypto.
 */

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Cuántos pasos de margen se aceptan a cada lado (relojes un poco desajustados). */
export const TOTP_WINDOW = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error('Clave base32 no válida');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Clave nueva: 20 bytes aleatorios (160 bits, lo que recomienda el RFC para SHA-1), en base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** El paso de tiempo de un instante (milisegundos). */
export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** El código de un paso concreto. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary = ((hmac[offset]! & 0x7f) << 24) | (hmac[offset + 1]! << 16) | (hmac[offset + 2]! << 8) | hmac[offset + 3]!;
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

function sameCode(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Comprueba un código: devuelve el paso al que corresponde (para no aceptarlo dos veces) o null.
 * Acepta el paso actual y TOTP_WINDOW a cada lado.
 */
export function matchTotp(secret: string, code: string, nowMs: number): number | null {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const current = totpStep(nowMs);
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta++) {
    if (sameCode(totpCode(secret, current + delta), clean)) return current + delta;
  }
  return null;
}

/** Enlace otpauth:// que las apps de verificación entienden (en el móvil, al pulsarlo se abre la app). */
export function otpauthUri(secret: string, account: string, issuer = 'Goblins'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---------- Códigos de recuperación ----------

export const RECOVERY_CODE_COUNT = 10;

/** Códigos de recuperación: 10 de la forma «abcd-efgh» (40 bits cada uno). Se enseñan una vez. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const code = base32Encode(randomBytes(5)).toLowerCase();
    return `${code.slice(0, 4)}-${code.slice(4, 8)}`;
  });
}

/** Normaliza lo que escribe la persona (mayúsculas, espacios, sin guion) antes de buscarlo. */
export function normalizeRecoveryCode(code: string): string {
  const clean = code.toLowerCase().replace(/[\s-]/g, '');
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/** De los códigos de recuperación solo se guarda el hash. */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

/** Si lo escrito parece un código de recuperación (y no uno de 6 cifras de la app). */
export function looksLikeRecoveryCode(code: string): boolean {
  return /^[a-z2-7]{8}$/.test(code.toLowerCase().replace(/[\s-]/g, ''));
}

import { UnauthorizedException } from '@nestjs/common';
import { claimTotpStep, getTwoFactor, useRecoveryCode, type Pool } from '@goblins/database';
import { hashRecoveryCode, looksLikeRecoveryCode, matchTotp } from './totp';

export type SecondFactorResult = 'not_enabled' | 'ok' | 'missing' | 'invalid';

/**
 * Segundo paso al entrar: si la cuenta tiene la verificación en dos pasos, comprueba el código de
 * la app (que no se haya usado ya) o un código de recuperación (que se gasta). Solo se llama después
 * de comprobar la contraseña, así que no da pistas a quien no la sepa.
 */
export async function checkSecondFactor(pool: Pool, userId: string, code: string | undefined, nowMs = Date.now()): Promise<SecondFactorResult> {
  const state = await getTwoFactor(pool, userId);
  if (!state?.enabledAt || !state.secret) return 'not_enabled';
  if (!code?.trim()) return 'missing';
  if (looksLikeRecoveryCode(code)) return (await useRecoveryCode(pool, userId, hashRecoveryCode(code))) ? 'ok' : 'invalid';
  const step = matchTotp(state.secret, code, nowMs);
  if (step === null) return 'invalid';
  return (await claimTotpStep(pool, userId, step)) ? 'ok' : 'invalid';
}

export const TWO_FACTOR_REQUIRED = 'two_factor_required';
export const TWO_FACTOR_INVALID = 'two_factor_invalid';

/** Si falta el código o no vale, corta con un 401 que la web reconoce (code) para pedirlo. */
export function requireSecondFactor(result: SecondFactorResult): void {
  if (result === 'missing') {
    throw new UnauthorizedException({ statusCode: 401, message: 'Escribe el código de tu app de verificación', code: TWO_FACTOR_REQUIRED });
  }
  if (result === 'invalid') {
    throw new UnauthorizedException({
      statusCode: 401,
      message: 'El código no es correcto o ya se usó. Espera al siguiente o usa un código de recuperación',
      code: TWO_FACTOR_INVALID,
    });
  }
}

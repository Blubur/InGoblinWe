'use client';

/**
 * Campo para el código de la verificación en dos pasos, en «Entrar» y «Crear cuenta»: aparece
 * cuando la API contesta que la cuenta lo necesita. Acepta el de 6 cifras de la app o uno de
 * recuperación.
 */
export function TwoFactorField() {
  return (
    <label>
      Código de verificación
      <input
        name="code"
        required
        autoFocus
        autoComplete="one-time-code"
        maxLength={20}
        placeholder="123456"
        // Sin inputMode numérico: también vale un código de recuperación (letras).
      />
      <span className="muted small-text">El de 6 cifras de tu app, o uno de tus códigos de recuperación.</span>
    </label>
  );
}

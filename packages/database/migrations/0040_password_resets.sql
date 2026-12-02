-- Restablecer la contraseña con un enlace por correo («¿Has olvidado tu contraseña?», o enviado por
-- el propietario desde el panel central). Como en la verificación del correo, del enlace solo se
-- guarda el hash, vale una vez y por tiempo limitado, y deja de valer si la cuenta cambia de correo.

CREATE TABLE password_resets (
  token_hash    text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- El correo al que se envió: si la cuenta lo cambia después, el enlace ya no vale.
  email         text NOT NULL,
  -- Quién lo pidió: null si fue la propia persona («he olvidado mi contraseña»).
  requested_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz
);

CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at DESC);

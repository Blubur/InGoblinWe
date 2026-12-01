-- Verificación del correo (documento unificado §20). Las cuentas que ya existían se dan por
-- verificadas; las nuevas (y las que cambian de correo) tienen que confirmarlo con el enlace que se
-- les envía. Del enlace solo se guarda el hash, y vale una vez y por tiempo limitado.

ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
UPDATE users SET email_verified_at = created_at;

CREATE TABLE email_verifications (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- El correo que se verifica: si la cuenta lo cambia después, el enlace ya no vale.
  email       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE INDEX email_verifications_user_idx ON email_verifications (user_id, created_at DESC);

-- Verificación en dos pasos (TOTP: códigos de 6 cifras de una app como Google Authenticator).
-- totp_secret se guarda al empezar a configurarla; solo cuenta cuando totp_enabled_at no es null
-- (tras confirmar un primer código). totp_last_step evita que un mismo código sirva dos veces.

ALTER TABLE users
  ADD COLUMN totp_secret text,
  ADD COLUMN totp_enabled_at timestamptz,
  ADD COLUMN totp_last_step bigint;

-- Códigos de recuperación, por si se pierde el móvil: de un solo uso y solo su hash.
CREATE TABLE user_recovery_codes (
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  used_at     timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

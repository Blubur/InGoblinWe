-- Lista negra de la plataforma y registro de inicios de sesión fallidos (panel central).
--
-- Lista negra: IPs (o rangos CIDR) y correos (o dominios enteros, guardados como «@dominio») que no
-- pueden registrarse ni iniciar sesión en ninguna comunidad ni en el panel central. Las cuentas
-- propietarias siguen entrando aunque su IP esté en la lista, para que nadie se quede fuera de su
-- propia plataforma. Una entrada puede caducar sola.

CREATE TABLE platform_blocklist (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('ip', 'email')),
  -- Ya normalizado: IP o CIDR canónicos; correo en minúsculas o «@dominio».
  value       text NOT NULL CHECK (char_length(value) BETWEEN 1 AND 254),
  reason      text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- null: no caduca.
  expires_at  timestamptz,
  UNIQUE (kind, value)
);

-- Intentos de inicio de sesión fallidos. Se guardan 30 días.
CREATE TABLE login_failures (
  id            bigserial PRIMARY KEY,
  -- La cuenta, si el correo existe.
  user_id       uuid REFERENCES users (id) ON DELETE CASCADE,
  email         text NOT NULL,
  ip            text NOT NULL DEFAULT '',
  -- Dónde fue: null en el panel central.
  community_id  uuid REFERENCES communities (id) ON DELETE SET NULL,
  -- password: contraseña incorrecta; unknown: no hay cuenta con ese correo; two_factor: código
  -- incorrecto; disabled: cuenta suspendida; blocked: IP o correo en la lista negra.
  reason        text NOT NULL CHECK (reason IN ('password', 'unknown', 'two_factor', 'disabled', 'blocked')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX login_failures_created_idx ON login_failures (created_at DESC);
CREATE INDEX login_failures_user_idx ON login_failures (user_id, created_at DESC) WHERE user_id IS NOT NULL;

-- Último aviso por correo de intentos fallidos enviado a la cuenta (para no enviar uno por intento).
ALTER TABLE users ADD COLUMN login_alert_sent_at timestamptz;

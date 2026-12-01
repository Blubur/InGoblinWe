-- Moderación (documento unificado §10, 20.1): reportes de mensajes, sanciones (silencio y
-- expulsión, temporales o permanentes), filtro de palabras y el historial de acciones de
-- moderación. Nada del historial se borra desde el foro.

CREATE TABLE moderation_settings (
  community_id   uuid PRIMARY KEY REFERENCES communities (id) ON DELETE CASCADE,
  -- Motivos para reportar: [{ "clave": "spam", "etiqueta": "Spam" }, …]
  report_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Filtro de palabras: [{ "palabra": "…", "accion": "censurar" | "bloquear" }]
  word_filter    jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id     uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  post_id          uuid,
  topic_id         uuid,
  forum_id         uuid,
  -- Autor del mensaje cuando se reportó (por si luego se borra).
  reported_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  reporter_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  reason           text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 40),
  comment          text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  -- Fragmento del mensaje cuando se reportó (texto, para el historial).
  excerpt          text NOT NULL DEFAULT '' CHECK (char_length(excerpt) <= 500),
  status           text NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto', 'resuelto', 'descartado')),
  resolved_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  resolution_note  text NOT NULL DEFAULT '' CHECK (char_length(resolution_note) <= 1000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  FOREIGN KEY (community_id, post_id) REFERENCES posts (community_id, id) ON DELETE SET NULL (post_id),
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE SET NULL (topic_id)
);

-- Una persona no reporta dos veces el mismo mensaje mientras el reporte siga abierto.
CREATE UNIQUE INDEX reports_open_once_idx ON reports (community_id, post_id, reporter_id) WHERE status = 'abierto' AND post_id IS NOT NULL;
CREATE INDEX reports_status_idx ON reports (community_id, status, created_at DESC);

CREATE TABLE member_sanctions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- silencio: puede leer, no participar. expulsion: no puede entrar en la comunidad.
  kind         text NOT NULL CHECK (kind IN ('silencio', 'expulsion')),
  reason       text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  -- null: permanente.
  expires_at   timestamptz,
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  revoked_by   uuid REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX member_sanctions_user_idx ON member_sanctions (community_id, user_id) WHERE revoked_at IS NULL;

CREATE TABLE moderation_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id   uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  actor_id       uuid REFERENCES users (id) ON DELETE SET NULL,
  action         text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 40),
  target_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Sin claves foráneas: la entrada se queda aunque se borre el tema o el mensaje.
  topic_id       uuid,
  post_id        uuid,
  -- Lo que hace falta para entenderla después (título del tema, motivo, duración…).
  details        text NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX moderation_log_recent_idx ON moderation_log (community_id, created_at DESC);
CREATE INDEX moderation_log_user_idx ON moderation_log (community_id, target_user_id, created_at DESC);

-- Suscripciones a temas y avisos.

-- Quién sigue cada tema. Se sigue automáticamente al escribir en él; se puede dejar de seguir.
CREATE TABLE topic_subscriptions (
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  topic_id     uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id, topic_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE CASCADE
);

CREATE INDEX topic_subscriptions_topic_idx ON topic_subscriptions (community_id, topic_id);

-- Avisos dentro del foro: una respuesta en un tema que sigues, una mención (@nombre) o una cita.
-- Uno por persona y mensaje (si un mensaje te menciona y además responde a un tema que sigues,
-- cuenta como mención). Se borran con el mensaje o el tema.
CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('reply', 'mention', 'quote')),
  topic_id     uuid NOT NULL,
  post_id      uuid NOT NULL,
  actor_id     uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  read_at      timestamptz,
  UNIQUE (community_id, user_id, post_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, post_id) REFERENCES posts (community_id, id) ON DELETE CASCADE
);

CREATE INDEX notifications_user_idx ON notifications (community_id, user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications (community_id, user_id) WHERE read_at IS NULL;
CREATE INDEX notifications_post_idx ON notifications (community_id, post_id);

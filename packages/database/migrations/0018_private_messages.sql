-- Mensajes privados (Fase 8): conversaciones de 2 a 20 miembros de una comunidad, siempre con la
-- cuenta (sin personajes). El HTML se limpia en la API con la misma lista blanca del foro, pero sin
-- scripts. Quien empieza la conversación puede añadir participantes.

CREATE TABLE conversations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id    uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  subject         text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200 AND btrim(subject) <> ''),
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id)
);

-- last_read_at: hasta cuándo ha leído; la conversación tiene algo nuevo si last_message_at es posterior.
-- Si la persona deja la comunidad, sale de sus conversaciones (sus mensajes quedan sin autor).
CREATE TABLE conversation_participants (
  community_id    uuid NOT NULL,
  conversation_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  joined_at       timestamptz NOT NULL DEFAULT now(),
  last_read_at    timestamptz,
  PRIMARY KEY (community_id, conversation_id, user_id),
  FOREIGN KEY (community_id, conversation_id) REFERENCES conversations (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

CREATE INDEX conversation_participants_user_idx ON conversation_participants (community_id, user_id);

CREATE TABLE private_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id    uuid NOT NULL,
  conversation_id uuid NOT NULL,
  author_id       uuid REFERENCES users (id) ON DELETE SET NULL,
  body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 100000 AND btrim(body) <> ''),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id),
  FOREIGN KEY (community_id, conversation_id) REFERENCES conversations (community_id, id) ON DELETE CASCADE
);

CREATE INDEX private_messages_conversation_idx ON private_messages (community_id, conversation_id, created_at, id);

-- Avisos de mensajes privados en la campana. Un aviso sin leer por persona y conversación: si
-- llegan más mensajes antes de leerlo, se actualiza en vez de acumular avisos.
ALTER TABLE notifications ALTER COLUMN topic_id DROP NOT NULL;
ALTER TABLE notifications ALTER COLUMN post_id DROP NOT NULL;
ALTER TABLE notifications ADD COLUMN conversation_id uuid;
ALTER TABLE notifications ADD COLUMN message_id uuid;
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('reply', 'mention', 'quote', 'private_message'));
ALTER TABLE notifications ADD CONSTRAINT notifications_target_check CHECK (
  (kind = 'private_message' AND conversation_id IS NOT NULL AND message_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL)
  OR (kind <> 'private_message' AND topic_id IS NOT NULL AND post_id IS NOT NULL
     AND conversation_id IS NULL AND message_id IS NULL)
);
ALTER TABLE notifications ADD CONSTRAINT notifications_conversation_fk
  FOREIGN KEY (community_id, conversation_id) REFERENCES conversations (community_id, id) ON DELETE CASCADE;
ALTER TABLE notifications ADD CONSTRAINT notifications_message_fk
  FOREIGN KEY (community_id, message_id) REFERENCES private_messages (community_id, id) ON DELETE CASCADE;
CREATE UNIQUE INDEX notifications_conversation_unread_idx ON notifications (community_id, user_id, conversation_id)
  WHERE read_at IS NULL AND conversation_id IS NOT NULL;

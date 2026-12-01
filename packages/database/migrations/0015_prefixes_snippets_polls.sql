-- Prefijos de tema, biblioteca personal de códigos y encuestas.

-- Prefijos que define cada comunidad ([Abierta], [Trama]…), con color. Un tema lleva uno o ninguno.
CREATE TABLE topic_prefixes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40 AND btrim(name) <> ''),
  color        text NOT NULL DEFAULT '#4f7f63' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  position     integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id)
);

CREATE UNIQUE INDEX topic_prefixes_name_idx ON topic_prefixes (community_id, lower(name));

ALTER TABLE topics ADD COLUMN prefix_id uuid;
ALTER TABLE topics ADD CONSTRAINT topics_prefix_fk
  FOREIGN KEY (community_id, prefix_id) REFERENCES topic_prefixes (community_id, id) ON DELETE SET NULL (prefix_id);
CREATE INDEX topics_prefix_idx ON topics (community_id, prefix_id) WHERE prefix_id IS NOT NULL;

-- Biblioteca personal de códigos HTML. Es de la cuenta (global, como el perfil). Se guarda tal
-- cual; al usarse en un mensaje, la API lo limpia como cualquier otro HTML.
CREATE TABLE user_snippets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100 AND btrim(name) <> ''),
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_snippets_user_idx ON user_snippets (user_id, lower(name));

-- Encuestas: una por tema, en su primer mensaje.
CREATE TABLE polls (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  topic_id     uuid NOT NULL,
  question     text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 300 AND btrim(question) <> ''),
  multiple     boolean NOT NULL DEFAULT false,
  closes_at    timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, topic_id),
  UNIQUE (community_id, id),
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE CASCADE
);

CREATE TABLE poll_options (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  poll_id      uuid NOT NULL,
  label        text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 200 AND btrim(label) <> ''),
  position     integer NOT NULL,
  UNIQUE (community_id, id),
  UNIQUE (poll_id, position),
  FOREIGN KEY (community_id, poll_id) REFERENCES polls (community_id, id) ON DELETE CASCADE
);

-- Un voto por persona y opción (con respuesta única, la API solo admite una opción por persona).
CREATE TABLE poll_votes (
  community_id uuid NOT NULL,
  poll_id      uuid NOT NULL,
  option_id    uuid NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, option_id, user_id),
  FOREIGN KEY (community_id, poll_id) REFERENCES polls (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, option_id) REFERENCES poll_options (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

CREATE INDEX poll_votes_user_idx ON poll_votes (poll_id, user_id);

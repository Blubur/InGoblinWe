-- Leídos/no leídos e historial de ediciones.

-- Hasta qué mensaje ha leído cada persona en cada tema (por seq, que solo crece dentro del tema).
-- Si la persona deja la comunidad o se borra el tema, la marca desaparece.
CREATE TABLE topic_reads (
  community_id  uuid NOT NULL,
  user_id       uuid NOT NULL,
  topic_id      uuid NOT NULL,
  last_read_seq bigint NOT NULL CHECK (last_read_seq >= 0),
  read_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id, topic_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE CASCADE
);

CREATE INDEX topic_reads_topic_idx ON topic_reads (community_id, topic_id);

-- «Marcar todo como leído»: lo que tuvo actividad antes de esta fecha cuenta como leído.
CREATE TABLE community_read_marks (
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  marked_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

-- Versiones anteriores de los mensajes: cada edición guarda aquí cómo estaba el mensaje antes.
-- Se borran con el mensaje. edited_by: quién hizo la edición que dejó atrás esta versión.
CREATE TABLE post_revisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  post_id      uuid NOT NULL,
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 100000),
  has_scripts  boolean NOT NULL DEFAULT false,
  edited_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (community_id, post_id) REFERENCES posts (community_id, id) ON DELETE CASCADE
);

CREATE INDEX post_revisions_post_idx ON post_revisions (community_id, post_id, created_at);

-- Al borrar un mensaje (hueco «Mensaje borrado») la API borra también su historial.

-- Personajes: cada miembro crea los suyos en cada comunidad (nombre, avatar por enlace, firma y
-- descripción) y elige con cuál escribe cada mensaje. El mensaje muestra el personaje y, más
-- pequeño, la cuenta que lo lleva.

CREATE TABLE characters (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64 AND btrim(name) <> ''),
  avatar_url   text NOT NULL DEFAULT ''
    CHECK (char_length(avatar_url) <= 500 AND (avatar_url = '' OR avatar_url ~ '^https://[^[:space:]]+$')),
  signature    text NOT NULL DEFAULT '' CHECK (char_length(signature) <= 300),
  bio          text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 2000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id),
  -- Si la persona deja la comunidad, sus personajes desaparecen (sus mensajes quedan sin personaje).
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

-- Dos personajes no pueden llamarse igual en la misma comunidad (evita suplantaciones).
CREATE UNIQUE INDEX characters_name_idx ON characters (community_id, lower(name));
CREATE INDEX characters_user_idx ON characters (community_id, user_id);

ALTER TABLE posts ADD COLUMN character_id uuid;
ALTER TABLE posts ADD CONSTRAINT posts_character_fk
  FOREIGN KEY (community_id, character_id) REFERENCES characters (community_id, id) ON DELETE SET NULL (character_id);
CREATE INDEX posts_character_idx ON posts (community_id, character_id) WHERE character_id IS NOT NULL;

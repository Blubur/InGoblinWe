-- Grupos, reglas de permiso y acceso (público/privado, visible/secreto).
--
-- Aislamiento: igual que en 0006 y 0007, todas las referencias entre tablas de una
-- comunidad usan claves foráneas compuestas (community_id, id).
--
-- Acceso:
--   access     'public'  = todos los miembros de la comunidad (no hay invitados)
--              'private' = solo quien tenga una regla que lo permita en ese nivel
--   visibility 'visible' = aparece en los listados aunque no se pueda entrar
--              'secret'  = no aparece en listados ni contadores y responde 404
-- Un elemento secreto tiene que ser privado: un elemento público lo puede entrar cualquier
-- miembro, así que esconderlo no tendría sentido.

CREATE TYPE access_mode AS ENUM ('public', 'private');
CREATE TYPE visibility_mode AS ENUM ('visible', 'secret');

ALTER TABLE categories
  ADD COLUMN access     access_mode     NOT NULL DEFAULT 'public',
  ADD COLUMN visibility visibility_mode NOT NULL DEFAULT 'visible',
  ADD CONSTRAINT categories_secret_is_private CHECK (visibility = 'visible' OR access = 'private');

ALTER TABLE forums
  ADD COLUMN access     access_mode     NOT NULL DEFAULT 'public',
  ADD COLUMN visibility visibility_mode NOT NULL DEFAULT 'visible',
  ADD CONSTRAINT forums_secret_is_private CHECK (visibility = 'visible' OR access = 'private');

ALTER TABLE topics
  ADD COLUMN access     access_mode     NOT NULL DEFAULT 'public',
  ADD COLUMN visibility visibility_mode NOT NULL DEFAULT 'visible',
  ADD CONSTRAINT topics_secret_is_private CHECK (visibility = 'visible' OR access = 'private');

-- Grupos de una comunidad.
CREATE TABLE groups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100 AND btrim(name) <> ''),
  description  text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id)
);

CREATE UNIQUE INDEX groups_name_idx ON groups (community_id, lower(name));

-- Miembros de un grupo: deben ser miembros de la comunidad. Si dejan la comunidad, salen
-- del grupo.
CREATE TABLE group_members (
  community_id uuid NOT NULL,
  group_id     uuid NOT NULL,
  user_id      uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, group_id, user_id),
  FOREIGN KEY (community_id, group_id) REFERENCES groups (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

CREATE INDEX group_members_user_idx ON group_members (community_id, user_id);

-- Reglas de permiso. Cada regla concede (allowed = true) o niega (allowed = false) una
-- clave de permiso a un grupo o a un usuario, en un ámbito:
--   sin category_id, forum_id ni topic_id = toda la comunidad
--   con uno de los tres                    = esa categoría, ese foro (y sus subforos) o ese tema
CREATE TABLE permission_rules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  group_id     uuid,
  user_id      uuid,
  category_id  uuid,
  forum_id     uuid,
  topic_id     uuid,
  permission   text NOT NULL CHECK (char_length(permission) BETWEEN 1 AND 60),
  allowed      boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- La regla es de un grupo o de un usuario, nunca de los dos.
  CHECK ((group_id IS NOT NULL)::int + (user_id IS NOT NULL)::int = 1),
  -- Como mucho un ámbito.
  CHECK ((category_id IS NOT NULL)::int + (forum_id IS NOT NULL)::int + (topic_id IS NOT NULL)::int <= 1),
  FOREIGN KEY (community_id, group_id) REFERENCES groups (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, category_id) REFERENCES categories (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, forum_id) REFERENCES forums (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE CASCADE
);

-- Una sola regla por sujeto, ámbito y permiso (volver a fijarla la sustituye).
CREATE UNIQUE INDEX permission_rules_unique_idx ON permission_rules (
  community_id,
  COALESCE(group_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(category_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(forum_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(topic_id, '00000000-0000-0000-0000-000000000000'::uuid),
  permission
);

CREATE INDEX permission_rules_community_idx ON permission_rules (community_id);

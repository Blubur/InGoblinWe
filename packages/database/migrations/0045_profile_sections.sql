-- Perfiles configurables: el administrador de cada comunidad decide qué secciones tiene el perfil
-- de sus miembros, en qué orden y quién ve cada una.
--
-- Tipos de sección:
--   bio, signature   biografía y firma (globales de la cuenta)
--   fields           un grupo de campos de perfil de la cuenta (puede haber varios)
--   stats            temas y mensajes
--   economy          puntos e inventario (si la tienda está activa)
--   communities      comunidades que ha creado y a las que pertenece
--   recent           sus últimos temas y mensajes
--   characters       sus personajes en esta comunidad
--   text             texto libre en HTML que escribe cada miembro (puede haber varias)
-- Solo fields y text pueden repetirse.
--
-- Visibilidad: members (todos los miembros), moderation (moderación), owner (solo la persona) o
-- groups (los grupos de group_ids). La persona dueña del perfil y los administradores ven siempre
-- todas sus secciones.

CREATE TABLE profile_sections (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('bio', 'signature', 'fields', 'stats', 'economy', 'communities', 'recent', 'characters', 'text')),
  title        text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80 AND btrim(title) <> ''),
  position     integer NOT NULL DEFAULT 0,
  visibility   text NOT NULL DEFAULT 'members' CHECK (visibility IN ('members', 'moderation', 'owner', 'groups')),
  group_ids    uuid[] NOT NULL DEFAULT '{}',
  -- recent: { "limit": 1-20, "show": "both" | "topics" | "posts" }; text: { "placeholder": "…" }.
  settings     jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id)
);

CREATE UNIQUE INDEX profile_sections_single_kind_idx ON profile_sections (community_id, kind) WHERE kind NOT IN ('fields', 'text');
CREATE INDEX profile_sections_order_idx ON profile_sections (community_id, position);

-- Sección de cada campo de la cuenta (null: va a la primera sección de campos).
ALTER TABLE profile_fields ADD COLUMN section_id uuid;
ALTER TABLE profile_fields
  ADD FOREIGN KEY (community_id, section_id) REFERENCES profile_sections (community_id, id) ON DELETE SET NULL (section_id);

-- Lo que cada miembro escribe en las secciones de texto libre (HTML ya limpio, sin scripts).
CREATE TABLE profile_section_texts (
  community_id uuid NOT NULL,
  section_id   uuid NOT NULL,
  user_id      uuid NOT NULL,
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (section_id, user_id),
  FOREIGN KEY (community_id, section_id) REFERENCES profile_sections (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

-- Las secciones de siempre (las que tenía el perfil hasta ahora), para una comunidad.
CREATE FUNCTION goblins_seed_profile_sections(p_community uuid) RETURNS void
  LANGUAGE sql AS $$
  INSERT INTO profile_sections (community_id, kind, title, position)
  VALUES (p_community, 'bio', 'Biografía', 0),
         (p_community, 'signature', 'Firma', 1),
         (p_community, 'fields', 'Datos en esta comunidad', 2),
         (p_community, 'stats', 'Actividad', 3),
         (p_community, 'economy', 'Puntos e inventario', 4),
         (p_community, 'communities', 'Comunidades', 5)
$$;

SELECT goblins_seed_profile_sections(id) FROM communities;

-- Cada comunidad nueva empieza con las mismas.
CREATE FUNCTION goblins_communities_seed_profile() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  PERFORM goblins_seed_profile_sections(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER communities_seed_profile
  AFTER INSERT ON communities
  FOR EACH ROW EXECUTE FUNCTION goblins_communities_seed_profile();

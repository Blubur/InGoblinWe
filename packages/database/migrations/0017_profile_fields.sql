-- Campos de perfil personalizados de cada comunidad (los crea su administrador): de la cuenta
-- (cada miembro los rellena en su perfil) o de los personajes (fichas de rol). Se muestran en el
-- miniperfil de los mensajes y en el perfil o la ficha completos.

CREATE TABLE profile_fields (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id      uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND btrim(name) <> ''),
  -- short_text: una línea; long_text: varias líneas con BBCode; select: una de las opciones;
  -- number: un número; url: enlace https; icon_link: enlace https que se muestra como un icono.
  kind              text NOT NULL CHECK (kind IN ('short_text', 'long_text', 'select', 'number', 'url', 'icon_link')),
  applies_to        text NOT NULL CHECK (applies_to IN ('account', 'character')),
  options           text[] NOT NULL DEFAULT '{}',
  -- Nombre del icono de Lucide (solo icon_link).
  icon              text NOT NULL DEFAULT '' CHECK (char_length(icon) <= 40),
  show_in_miniprofile boolean NOT NULL DEFAULT true,
  position          integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id),
  CHECK (kind <> 'select' OR cardinality(options) BETWEEN 1 AND 50)
);

CREATE UNIQUE INDEX profile_fields_name_idx ON profile_fields (community_id, applies_to, lower(name));

-- Valores: de una cuenta (miembro) o de un personaje, nunca de los dos.
CREATE TABLE profile_field_values (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  field_id     uuid NOT NULL,
  user_id      uuid,
  character_id uuid,
  value        text NOT NULL CHECK (char_length(value) BETWEEN 1 AND 5000),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((user_id IS NULL) <> (character_id IS NULL)),
  FOREIGN KEY (community_id, field_id) REFERENCES profile_fields (community_id, id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, character_id) REFERENCES characters (community_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX profile_field_values_user_idx ON profile_field_values (field_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX profile_field_values_character_idx ON profile_field_values (field_id, character_id) WHERE character_id IS NOT NULL;
CREATE INDEX profile_field_values_owner_idx ON profile_field_values (community_id, user_id, character_id);

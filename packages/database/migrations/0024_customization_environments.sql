-- Personalización: entornos de pruebas (documento unificado 5.4.1). Cada entorno es un juego
-- completo de archivos con su historial: «Principal» y los que cree la comunidad (p. ej. «Navidad»),
-- para experimentar sin tocar el foro. Se previsualiza y se publica el entorno elegido.

CREATE TABLE customization_environments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND btrim(name) <> ''),
  -- El principal existe siempre y no se borra (uno por comunidad).
  is_main      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (community_id, id)
);

CREATE UNIQUE INDEX customization_environments_name_idx ON customization_environments (community_id, lower(name));
CREATE UNIQUE INDEX customization_environments_main_idx ON customization_environments (community_id) WHERE is_main;

-- Todas las comunidades estrenan su «Principal», con los archivos que ya tenían.
INSERT INTO customization_environments (community_id, name, is_main)
SELECT id, 'Principal', true FROM communities;

ALTER TABLE customization_files ADD COLUMN environment_id uuid;

UPDATE customization_files f
   SET environment_id = e.id
  FROM customization_environments e
 WHERE e.community_id = f.community_id AND e.is_main;

ALTER TABLE customization_files
  ALTER COLUMN environment_id SET NOT NULL,
  ADD CONSTRAINT customization_files_environment_fkey
    FOREIGN KEY (community_id, environment_id) REFERENCES customization_environments (community_id, id) ON DELETE CASCADE;

-- Una ruta por entorno (antes, por comunidad), sin distinguir mayúsculas.
DROP INDEX customization_files_path_idx;
CREATE UNIQUE INDEX customization_files_path_idx ON customization_files (environment_id, lower(path));

-- De qué entorno salió cada publicación (null si ese entorno ya no existe o es anterior a esto).
ALTER TABLE customization_publications
  ADD COLUMN environment_id uuid REFERENCES customization_environments (id) ON DELETE SET NULL;

UPDATE customization_publications p
   SET environment_id = e.id
  FROM customization_environments e
 WHERE e.community_id = p.community_id AND e.is_main;

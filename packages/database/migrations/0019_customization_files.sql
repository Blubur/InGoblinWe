-- Personalización (Fase 5): archivos de texto de cada comunidad (HTML, CSS, SCSS, JS, JSON,
-- Markdown, SVG) que editan sus administradores, con historial de versiones. La compilación y la
-- publicación llegan en otra migración; aquí solo se guardan los archivos.
--
-- La ruta empieza por una de las carpetas permitidas y termina en una extensión permitida; solo
-- letras, números, guion, guion bajo y punto (sin «..» ni barras al principio o al final). La API
-- valida lo mismo con mensajes claros; aquí queda como red de seguridad.

CREATE TABLE customization_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  path         text NOT NULL CHECK (
    char_length(path) BETWEEN 3 AND 200
    AND path ~ '^(templates|styles|scripts|config|pages)(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\.(html|css|scss|js|json|md|svg|txt)$'
    AND path !~ '\.\.'
  ),
  content      text NOT NULL DEFAULT '' CHECK (char_length(content) <= 500000),
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (community_id, id)
);

-- Una ruta por comunidad, sin distinguir mayúsculas (evita «Main.css» y «main.css» a la vez).
CREATE UNIQUE INDEX customization_files_path_idx ON customization_files (community_id, lower(path));

-- Cada guardado deja una versión (también la primera). Se conservan las últimas de cada archivo;
-- al borrar el archivo se va su historial.
CREATE TABLE customization_file_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL,
  file_id      uuid NOT NULL,
  version      integer NOT NULL CHECK (version >= 1),
  content      text NOT NULL CHECK (char_length(content) <= 500000),
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (file_id, version),
  FOREIGN KEY (community_id, file_id) REFERENCES customization_files (community_id, id) ON DELETE CASCADE
);

CREATE INDEX customization_file_versions_file_idx ON customization_file_versions (community_id, file_id, version DESC);

-- Biblioteca comunitaria (documento unificado 9): temas, plantillas sueltas y extensiones que los
-- administradores comparten entre comunidades, gratis. Cada recurso tiene versiones; la comunidad
-- que instala uno guarda una copia y un vínculo para enterarse de versiones nuevas.
--
-- Revisión mixta: lo que no lleva JavaScript (temas y plantillas sin scripts) sale aprobado al
-- momento; las extensiones y todo lo que lleve JS queda «pendiente» hasta que la propietaria de la
-- plataforma lo aprueba en el panel central.

CREATE TABLE library_resources (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- tema: un tema entero de la personalización; plantillas: archivos sueltos; extension: un paquete.
  kind                text NOT NULL CHECK (kind IN ('tema', 'plantillas', 'extension')),
  name                text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  summary             text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 200),
  description         text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  tags                text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 8),
  license             text NOT NULL CHECK (char_length(license) BETWEEN 1 AND 40),
  -- Capturas: enlaces https a imágenes alojadas fuera (como los avatares).
  preview_urls        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(preview_urls) <= 4),
  author_user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  origin_community_id uuid REFERENCES communities (id) ON DELETE SET NULL,
  -- Solo extensiones: el id del manifiesto (no cambia entre versiones).
  extension_key       text CHECK (extension_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- activo; retirado (por su autor; puede volver); bloqueado (por la plataforma).
  status              text NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'retirado', 'bloqueado')),
  featured            boolean NOT NULL DEFAULT false,
  install_count       integer NOT NULL DEFAULT 0,
  -- Número de la última versión aprobada (0: ninguna todavía; no sale en el catálogo).
  latest_version      integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'extension') = (extension_key IS NOT NULL))
);

CREATE INDEX library_resources_catalog_idx ON library_resources (status, kind, updated_at DESC);
CREATE INDEX library_resources_author_idx ON library_resources (author_user_id);

CREATE TABLE library_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id   uuid NOT NULL REFERENCES library_resources (id) ON DELETE CASCADE,
  -- 1, 2, 3… por recurso.
  number        integer NOT NULL CHECK (number >= 1),
  -- Lo que ve la gente (1.2.0); en extensiones, la versión del manifiesto.
  label         text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  changelog     text NOT NULL DEFAULT '' CHECK (char_length(changelog) <= 2000),
  -- [{ "path": "templates/portada.html", "content": "…" }, …]
  files         jsonb NOT NULL,
  size          integer NOT NULL,
  has_scripts   boolean NOT NULL DEFAULT false,
  review_status text NOT NULL CHECK (review_status IN ('aprobada', 'pendiente', 'rechazada')),
  review_note   text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 1000),
  reviewed_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at   timestamptz,
  published_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resource_id, number)
);

CREATE INDEX library_versions_pending_idx ON library_versions (created_at) WHERE review_status = 'pendiente';

-- Lo que cada comunidad tiene instalado de la biblioteca (una fila por recurso). La copia vive en
-- su sitio de siempre (archivos de un tema o extensión instalada); esto es el vínculo.
CREATE TABLE library_installs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id   uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  resource_id    uuid NOT NULL REFERENCES library_resources (id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  -- Temas y plantillas: el tema (entorno) donde se copiaron los archivos.
  environment_id uuid REFERENCES customization_environments (id) ON DELETE SET NULL,
  extension_key  text,
  -- { "ruta": "sha256 del contenido instalado" }: para saber si alguien los tocó después.
  file_hashes    jsonb NOT NULL DEFAULT '{}'::jsonb,
  installed_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  installed_at   timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, resource_id)
);

CREATE INDEX library_installs_resource_idx ON library_installs (resource_id);

CREATE TABLE library_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id      uuid NOT NULL REFERENCES library_resources (id) ON DELETE CASCADE,
  reporter_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  community_id     uuid REFERENCES communities (id) ON DELETE SET NULL,
  reason           text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 1000),
  status           text NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto', 'cerrado')),
  closed_by        uuid REFERENCES users (id) ON DELETE SET NULL,
  closed_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Una persona no reporta dos veces lo mismo mientras el primero siga abierto.
CREATE UNIQUE INDEX library_reports_open_idx ON library_reports (resource_id, reporter_user_id) WHERE status = 'abierto';
CREATE INDEX library_reports_status_idx ON library_reports (status, created_at DESC);

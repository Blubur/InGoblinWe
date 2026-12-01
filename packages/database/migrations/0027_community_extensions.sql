-- Extensiones de cada comunidad (documento unificado 14): un paquete con manifiesto (nombre,
-- versión, permisos que pide, ajustes que ofrece) y sus archivos (scripts aislados y CSS). Se
-- instalan desactivadas; al activarlas, sus scripts corren en un iframe aislado con solo los
-- permisos declarados. Nunca código de servidor.

CREATE TABLE community_extensions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id  uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  -- Identificador del manifiesto (único en la comunidad): minúsculas, números y _.
  extension_key text NOT NULL CHECK (extension_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  version       text NOT NULL CHECK (char_length(version) BETWEEN 1 AND 40),
  manifest      jsonb NOT NULL,
  -- [{ "path": "scripts/main.js", "content": "…" }, …]
  files         jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Valores de los ajustes ({ "clave": valor }); se conservan al actualizar.
  settings      jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled       boolean NOT NULL DEFAULT false,
  installed_at  timestamptz NOT NULL DEFAULT now(),
  installed_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (community_id, extension_key)
);

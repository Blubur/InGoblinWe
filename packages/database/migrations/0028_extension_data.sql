-- Datos que guardan las extensiones (clave → valor JSON). Dos espacios por extensión:
--   - de la comunidad (user_id NULL): los leen todos los miembros; los escribe quien gestiona
--     las extensiones (permiso datos.comunidad);
--   - de cada miembro (user_id): cada uno escribe los suyos y todos los pueden leer (permiso
--     datos.miembros), p. ej. votos, inscripciones o un contador por persona.
-- Al desinstalar la extensión se borran; al actualizarla se conservan.

CREATE TABLE extension_data (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id  uuid NOT NULL,
  extension_key text NOT NULL,
  user_id       uuid REFERENCES users (id) ON DELETE CASCADE,
  data_key      text NOT NULL CHECK (data_key ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  value         jsonb NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  FOREIGN KEY (community_id, extension_key) REFERENCES community_extensions (community_id, extension_key) ON DELETE CASCADE
);

CREATE UNIQUE INDEX extension_data_community_idx ON extension_data (community_id, extension_key, data_key) WHERE user_id IS NULL;
CREATE UNIQUE INDEX extension_data_member_idx ON extension_data (community_id, extension_key, user_id, data_key) WHERE user_id IS NOT NULL;
CREATE INDEX extension_data_key_idx ON extension_data (community_id, extension_key, data_key);

-- Personalización (Fase 5, tanda 2): publicaciones. Al pulsar «Publicar», la API compila los
-- archivos (SCSS → CSS, JavaScript comprobado, librería CSS elegida en config/theme.json) y guarda
-- el resultado aquí. Las páginas del foro cargan la publicación activa; se puede volver a una
-- anterior. Se conservan las últimas.

CREATE TABLE customization_publications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  css          text NOT NULL DEFAULT '' CHECK (char_length(css) <= 2000000),
  js           text NOT NULL DEFAULT '' CHECK (char_length(js) <= 1000000),
  library      text NOT NULL DEFAULT 'ninguna' CHECK (library ~ '^[a-z]{1,30}$'),
  is_active    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (community_id, id)
);

-- Como mucho una publicación activa por comunidad.
CREATE UNIQUE INDEX customization_publications_active_idx ON customization_publications (community_id) WHERE is_active;
CREATE INDEX customization_publications_community_idx ON customization_publications (community_id, created_at DESC);

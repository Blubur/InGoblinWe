-- Ajustes de toda la plataforma. Por ahora, solo el aviso global (banner) que se puede mostrar en
-- todas las comunidades a la vez, por ejemplo para avisar de un mantenimiento. Fila única.

CREATE TABLE platform_settings (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  banner_message  text NOT NULL DEFAULT '',
  banner_enabled  boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (id) VALUES (true);

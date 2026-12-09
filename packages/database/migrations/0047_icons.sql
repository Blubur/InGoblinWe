-- Iconos en categorías, foros y grupos: el nombre de un icono de Lucide (o su alias en español,
-- como «dados» o «corona») o el de un icono propio de la comunidad (icons/<nombre>.svg en
-- Personalización). Vacío: sin icono.
ALTER TABLE categories ADD COLUMN icon text NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z0-9_-]{0,64}$');
ALTER TABLE forums ADD COLUMN icon text NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z0-9_-]{0,64}$');
ALTER TABLE groups ADD COLUMN icon text NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z0-9_-]{0,64}$');

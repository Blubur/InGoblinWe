-- Personalización: interruptor del CSS base de Goblins (config/theme.json → "cssBase": false).
-- Con false, las páginas del foro se pintan sin el CSS de Goblins (Administración siempre lo lleva).

ALTER TABLE customization_publications
  ADD COLUMN base_css boolean NOT NULL DEFAULT true;

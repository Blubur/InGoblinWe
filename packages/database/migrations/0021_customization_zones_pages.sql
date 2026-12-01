-- Personalización (Fase 5, tanda 3): zonas HTML y páginas propias en cada publicación.
-- zones: {"header": "...", "footer": "...", "home": "...", "sidebar": "..."} (HTML de templates/).
-- pages: {"normas": {"title": "...", "html": "..."}, "guia/inicio": {...}} (de pages/, HTML o
-- Markdown ya convertido). Se publican junto con el CSS y el JS.

ALTER TABLE customization_publications
  ADD COLUMN zones jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(zones) = 'object' AND octet_length(zones::text) <= 1000000),
  ADD COLUMN pages jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(pages) = 'object' AND octet_length(pages::text) <= 3000000);

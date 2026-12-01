-- Plantillas (Fase 6, tanda 1): variables propias de la comunidad (config/variables.json), que se
-- publican con lo demás y se usan en las plantillas como {{ nombre }}.

ALTER TABLE customization_publications
  ADD COLUMN variables jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(variables) = 'object' AND octet_length(variables::text) <= 200000);

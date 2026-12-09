-- Búsqueda en temas y mensajes con la búsqueda de texto de PostgreSQL (configuración «spanish»:
-- «dragones» encuentra «dragón», sin importar las tildes).
--
-- goblins_post_text: el texto de un mensaje sin etiquetas ni entidades HTML, con los espacios
-- juntados. Quita también los caracteres 2 y 3, que la búsqueda usa para marcar las coincidencias
-- en los extractos (ts_headline con StartSel = chr(2) y StopSel = chr(3)).
-- goblins_search_vector: el vector de búsqueda de un mensaje. Las dos son IMMUTABLE para poder
-- indexarlas; las consultas deben usar exactamente la misma expresión que el índice.

CREATE FUNCTION goblins_post_text(body text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN btrim(regexp_replace(
  replace(replace(replace(replace(replace(replace(replace(
    regexp_replace(body, '<[^>]*>', ' ', 'g'),
    '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'),
    chr(2), ''),
  '[\s' || chr(3) || ']+', ' ', 'g'));

CREATE FUNCTION goblins_search_vector(body text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN to_tsvector('spanish'::regconfig, goblins_post_text(body));

-- Los mensajes borrados no se buscan (su texto ya está vacío) y los ocultos tampoco.
CREATE INDEX posts_search_idx ON posts USING gin (goblins_search_vector(body))
  WHERE deleted_at IS NULL AND hidden_at IS NULL;

CREATE INDEX topics_title_search_idx ON topics USING gin (to_tsvector('spanish'::regconfig, title));

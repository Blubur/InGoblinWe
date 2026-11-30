-- Mensajes en HTML. El texto de los mensajes pasa a ser HTML, limpiado siempre por la API antes de
-- guardarlo (lista blanca de etiquetas, atributos y propiedades de style; ver
-- apps/api/src/forum/post-html.ts). Quien lo muestre lo pinta tal cual dentro de .post-html.
--
-- has_scripts: el mensaje conserva algún <script src="https://…"> (solo quien tiene post.scripts);
-- la web lo muestra en un iframe aislado (sandbox="allow-scripts", sin el origen de la página).

ALTER TABLE posts ADD COLUMN has_scripts boolean NOT NULL DEFAULT false;

-- Los mensajes existentes eran texto plano: se escapan y cada salto de línea pasa a <br>.
UPDATE posts
   SET body = '<p>' || replace(replace(replace(replace(body, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\n', '<br>') || '</p>'
 WHERE deleted_at IS NULL;

-- El HTML ocupa más que el texto: el tope sube de 50.000 a 100.000 caracteres.
ALTER TABLE posts DROP CONSTRAINT posts_body_check;
ALTER TABLE posts ADD CONSTRAINT posts_body_check CHECK (
  (deleted_at IS NULL AND char_length(body) BETWEEN 1 AND 100000 AND btrim(body) <> '')
  OR (deleted_at IS NOT NULL AND body = '' AND NOT has_scripts)
);

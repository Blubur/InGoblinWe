-- Avatar por enlace. Las imágenes se alojan fuera (decisión del usuario, para no gastar espacio
-- en la base): aquí solo se guarda la dirección. El servidor nunca la descarga; la pide el
-- navegador de quien mira. Vacío = sin avatar (se muestra la inicial).

ALTER TABLE users
  ADD COLUMN avatar_url text NOT NULL DEFAULT ''
    CHECK (char_length(avatar_url) <= 500 AND (avatar_url = '' OR avatar_url ~ '^https://[^[:space:]]+$'));

-- Borrado de mensajes.
--
-- Un mensaje borrado deja un hueco «Mensaje borrado» en el tema: la fila se conserva para que la
-- conversación no pierda el hilo (y reply_count no cambia), pero el texto se vacía. Borrar el
-- primer mensaje de un tema borra el tema entero (DELETE en topics; los mensajes caen en cascada),
-- así que eso no pasa por aquí.

ALTER TABLE posts ADD COLUMN deleted_at timestamptz;

-- El texto solo puede estar vacío en un mensaje borrado, y en uno borrado siempre lo está.
ALTER TABLE posts DROP CONSTRAINT posts_body_check;
ALTER TABLE posts ADD CONSTRAINT posts_body_check CHECK (
  (deleted_at IS NULL AND char_length(body) BETWEEN 1 AND 50000 AND btrim(body) <> '')
  OR (deleted_at IS NOT NULL AND body = '')
);

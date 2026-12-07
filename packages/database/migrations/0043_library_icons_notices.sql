-- Biblioteca comunitaria, segunda parte: paquetes de iconos y aviso al autor cuando la plataforma
-- revisa una versión suya.

-- Paquetes de iconos: SVG de la carpeta icons/ de un tema.
ALTER TABLE library_resources DROP CONSTRAINT library_resources_kind_check;
ALTER TABLE library_resources ADD CONSTRAINT library_resources_kind_check
  CHECK (kind IN ('tema', 'plantillas', 'iconos', 'extension'));

-- Aviso «library»: llega a su autor, en la comunidad desde la que publicó (solo detalle y actor).
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('reply', 'mention', 'quote', 'private_message', 'report', 'moderation', 'inventory', 'library'));
ALTER TABLE notifications DROP CONSTRAINT notifications_target_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_target_check CHECK (
  (kind = 'private_message' AND conversation_id IS NOT NULL AND message_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
  OR (kind = 'report' AND report_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind = 'moderation' AND sanction_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind IN ('inventory', 'library')
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL
     AND report_id IS NULL AND sanction_id IS NULL)
  OR (kind IN ('reply', 'mention', 'quote') AND topic_id IS NOT NULL AND post_id IS NOT NULL
     AND conversation_id IS NULL AND message_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
);

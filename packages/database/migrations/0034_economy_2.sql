-- Puntos, segunda parte (documento unificado 16.1):
-- - Quitar los puntos de un mensaje al borrarlo (ajuste, activo por defecto): un movimiento
--   «anulacion» por mensaje, que nunca deja el saldo en negativo.
-- - Rangos: títulos según los puntos ganados, el saldo o los mensajes.
-- - Aviso en la campana al recibir un artículo (entrega o regalo).

ALTER TABLE economy_settings ADD COLUMN revoke_on_delete boolean NOT NULL DEFAULT true;
-- Rangos: [{ "nombre": "Aprendiz", "minimo": 0 }, …]. Cada miembro tiene el de mayor mínimo que alcanza.
ALTER TABLE economy_settings ADD COLUMN ranks jsonb NOT NULL DEFAULT '[]'::jsonb;
-- Con qué se miden los rangos y la clasificación: ganados (todo lo recibido menos lo gastado en
-- la tienda: no se baja de rango por comprar), saldo o mensajes publicados.
ALTER TABLE economy_settings ADD COLUMN rank_basis text NOT NULL DEFAULT 'ganados'
  CHECK (rank_basis IN ('ganados', 'saldo', 'mensajes'));

-- Movimiento nuevo: anulación de los puntos de un mensaje borrado (uno como mucho por mensaje).
ALTER TABLE points_ledger DROP CONSTRAINT points_ledger_kind_check;
ALTER TABLE points_ledger ADD CONSTRAINT points_ledger_kind_check
  CHECK (kind IN ('tema', 'respuesta', 'compra', 'ajuste', 'anulacion'));
DROP INDEX points_ledger_post_idx;
CREATE UNIQUE INDEX points_ledger_post_idx ON points_ledger (community_id, post_id)
  WHERE post_id IS NOT NULL AND kind IN ('tema', 'respuesta');
CREATE UNIQUE INDEX points_ledger_revoke_idx ON points_ledger (community_id, post_id)
  WHERE post_id IS NOT NULL AND kind = 'anulacion';

-- Avisos de inventario: «inventory», con su texto en details (sin tema, mensaje ni conversación).
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('reply', 'mention', 'quote', 'private_message', 'report', 'moderation', 'inventory'));
ALTER TABLE notifications DROP CONSTRAINT notifications_target_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_target_check CHECK (
  (kind = 'private_message' AND conversation_id IS NOT NULL AND message_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
  OR (kind = 'report' AND report_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind = 'moderation' AND sanction_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind = 'inventory'
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL
     AND report_id IS NULL AND sanction_id IS NULL)
  OR (kind IN ('reply', 'mention', 'quote') AND topic_id IS NOT NULL AND post_id IS NOT NULL
     AND conversation_id IS NULL AND message_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
);

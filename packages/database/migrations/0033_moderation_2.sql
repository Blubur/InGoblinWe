-- Moderación, segunda parte (documento unificado §10 y 20.1):
-- - Reportar perfiles y mensajes privados, además de mensajes del foro.
-- - Advertencias: una sanción sin efecto que queda en el historial y avisa a la persona.
-- - Ocultar mensajes del foro: a mano o automáticamente al llegar a N reportes abiertos.
-- - Avisos de moderación en la campana: a los moderadores (reporte nuevo) y a la persona
--   sancionada o advertida.

-- ---------- Reportes de perfiles y de mensajes privados ----------

ALTER TABLE reports ADD COLUMN target_kind text NOT NULL DEFAULT 'mensaje'
  CHECK (target_kind IN ('mensaje', 'perfil', 'privado'));
ALTER TABLE reports ADD COLUMN conversation_id uuid;
ALTER TABLE reports ADD COLUMN message_id uuid;
ALTER TABLE reports ADD CONSTRAINT reports_conversation_fk
  FOREIGN KEY (community_id, conversation_id) REFERENCES conversations (community_id, id) ON DELETE SET NULL (conversation_id);
ALTER TABLE reports ADD CONSTRAINT reports_message_fk
  FOREIGN KEY (community_id, message_id) REFERENCES private_messages (community_id, id) ON DELETE SET NULL (message_id);

-- Un reporte abierto por persona y perfil, y por persona y mensaje privado.
CREATE UNIQUE INDEX reports_open_profile_idx ON reports (community_id, reported_user_id, reporter_id)
  WHERE status = 'abierto' AND target_kind = 'perfil' AND reported_user_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_private_idx ON reports (community_id, message_id, reporter_id)
  WHERE status = 'abierto' AND message_id IS NOT NULL;
CREATE INDEX reports_post_open_idx ON reports (community_id, post_id) WHERE status = 'abierto' AND post_id IS NOT NULL;

-- ---------- Ajustes ----------

-- auto_hide_threshold: con tantos reportes abiertos (de personas distintas) un mensaje se oculta
-- hasta que un moderador lo revise. null: no se oculta solo.
ALTER TABLE moderation_settings ADD COLUMN auto_hide_threshold integer
  CHECK (auto_hide_threshold IS NULL OR auto_hide_threshold BETWEEN 1 AND 50);
-- notify_moderators: avisar en la campana a quien puede atender un reporte nuevo.
ALTER TABLE moderation_settings ADD COLUMN notify_moderators boolean NOT NULL DEFAULT true;

-- ---------- Mensajes ocultos ----------

-- Oculto: solo lo ven su autor y quien modera ese foro; los demás ven un hueco.
ALTER TABLE posts ADD COLUMN hidden_at timestamptz;

-- ---------- Advertencias ----------

ALTER TABLE member_sanctions DROP CONSTRAINT member_sanctions_kind_check;
ALTER TABLE member_sanctions ADD CONSTRAINT member_sanctions_kind_check
  CHECK (kind IN ('silencio', 'expulsion', 'advertencia'));

-- ---------- Avisos de moderación ----------

-- report: reporte nuevo para un moderador (report_id).
-- moderation: a la persona sancionada o advertida (details lleva el texto; sanction_id la sanción).
ALTER TABLE notifications ADD COLUMN report_id uuid REFERENCES reports (id) ON DELETE CASCADE;
ALTER TABLE notifications ADD COLUMN sanction_id uuid REFERENCES member_sanctions (id) ON DELETE CASCADE;
ALTER TABLE notifications ADD COLUMN details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 600);
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('reply', 'mention', 'quote', 'private_message', 'report', 'moderation'));
ALTER TABLE notifications DROP CONSTRAINT notifications_target_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_target_check CHECK (
  (kind = 'private_message' AND conversation_id IS NOT NULL AND message_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
  OR (kind = 'report' AND report_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind = 'moderation' AND sanction_id IS NOT NULL
     AND topic_id IS NULL AND post_id IS NULL AND conversation_id IS NULL AND message_id IS NULL)
  OR (kind IN ('reply', 'mention', 'quote') AND topic_id IS NOT NULL AND post_id IS NOT NULL
     AND conversation_id IS NULL AND message_id IS NULL AND report_id IS NULL AND sanction_id IS NULL)
);
-- Un aviso por moderador y reporte.
CREATE UNIQUE INDEX notifications_report_idx ON notifications (community_id, user_id, report_id) WHERE report_id IS NOT NULL;

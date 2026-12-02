-- Registro de lo que hace el propietario desde el panel central: crear o suspender una comunidad,
-- dar o quitar el permiso de crear comunidades, suspender o reactivar una cuenta. No registra nada
-- de dentro de una comunidad (eso es moderation_actions); esto es solo plataforma.

CREATE TABLE platform_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX platform_audit_log_created_at_idx ON platform_audit_log (created_at DESC);

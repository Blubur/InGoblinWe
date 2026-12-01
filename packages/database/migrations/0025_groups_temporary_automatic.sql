-- Grupos temporales y automáticos (documento unificado 7.1).
-- - Temporales: una membresía puede caducar (expires_at); pasada esa fecha ya no cuenta.
-- - Automáticos: un grupo con auto_min_posts y/o auto_min_days incluye solo a quien cumple las
--   condiciones (mensajes escritos y días en la comunidad), además de los que se añadan a mano.
-- goblins_in_group() decide si una persona está en un grupo; la usan los permisos, el
-- directorio y los recuentos, para que todos digan lo mismo.

ALTER TABLE group_members ADD COLUMN expires_at timestamptz;

ALTER TABLE groups
  ADD COLUMN auto_min_posts integer CHECK (auto_min_posts BETWEEN 0 AND 1000000),
  ADD COLUMN auto_min_days  integer CHECK (auto_min_days BETWEEN 0 AND 36500);

CREATE INDEX posts_author_count_idx ON posts (community_id, author_id) WHERE deleted_at IS NULL;

CREATE FUNCTION goblins_in_group(p_community uuid, p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
           SELECT 1 FROM group_members gm
            WHERE gm.community_id = p_community AND gm.group_id = p_group AND gm.user_id = p_user
              AND (gm.expires_at IS NULL OR gm.expires_at > now()))
      OR EXISTS (
           SELECT 1 FROM groups g
             JOIN memberships ms ON ms.community_id = g.community_id AND ms.user_id = p_user
            WHERE g.community_id = p_community AND g.id = p_group
              AND (g.auto_min_posts IS NOT NULL OR g.auto_min_days IS NOT NULL)
              AND (g.auto_min_days IS NULL OR ms.created_at <= now() - make_interval(days => g.auto_min_days))
              AND (g.auto_min_posts IS NULL OR (
                    SELECT count(*) FROM posts p
                     WHERE p.community_id = p_community AND p.author_id = p_user AND p.deleted_at IS NULL
                  ) >= g.auto_min_posts))
$$;

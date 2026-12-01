-- Número de miembro dentro de cada comunidad, para direcciones cortas de perfil (/u23). Cada
-- comunidad cuenta desde 1 por orden de llegada; un número no se reutiliza (si alguien se va y
-- vuelve, recibe uno nuevo).

ALTER TABLE communities ADD COLUMN next_member_number integer NOT NULL DEFAULT 1;
ALTER TABLE memberships ADD COLUMN member_number integer;

-- Los miembros que ya había: por orden de llegada.
UPDATE memberships m SET member_number = s.n
  FROM (SELECT id, row_number() OVER (PARTITION BY community_id ORDER BY created_at, id) AS n FROM memberships) s
 WHERE s.id = m.id;
UPDATE communities c
   SET next_member_number = COALESCE((SELECT max(member_number) FROM memberships m WHERE m.community_id = c.id), 0) + 1;

ALTER TABLE memberships ALTER COLUMN member_number SET NOT NULL;
ALTER TABLE memberships ADD CONSTRAINT memberships_number_unique UNIQUE (community_id, member_number);

-- Al entrar alguien, toma el siguiente número de su comunidad. La fila de la comunidad queda
-- bloqueada hasta el final de la transacción, así que dos altas a la vez no se pisan. Si ya era
-- miembro (el INSERT chocará con ON CONFLICT), no se gasta número.
CREATE FUNCTION goblins_assign_member_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.member_number IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM memberships WHERE community_id = NEW.community_id AND user_id = NEW.user_id) THEN
    NEW.member_number := 0;
    RETURN NEW;
  END IF;
  UPDATE communities SET next_member_number = next_member_number + 1
   WHERE id = NEW.community_id
   RETURNING next_member_number - 1 INTO NEW.member_number;
  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_assign_number
  BEFORE INSERT ON memberships
  FOR EACH ROW EXECUTE FUNCTION goblins_assign_member_number();

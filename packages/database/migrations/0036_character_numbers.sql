-- Número de personaje dentro de cada comunidad, para direcciones cortas (/pj12), igual que el
-- número de miembro (0035): por orden de creación, sin reutilizar números.

ALTER TABLE communities ADD COLUMN next_character_number integer NOT NULL DEFAULT 1;
ALTER TABLE characters ADD COLUMN character_number integer;

UPDATE characters ch SET character_number = s.n
  FROM (SELECT id, row_number() OVER (PARTITION BY community_id ORDER BY created_at, id) AS n FROM characters) s
 WHERE s.id = ch.id;
UPDATE communities c
   SET next_character_number = COALESCE((SELECT max(character_number) FROM characters ch WHERE ch.community_id = c.id), 0) + 1;

ALTER TABLE characters ALTER COLUMN character_number SET NOT NULL;
ALTER TABLE characters ADD CONSTRAINT characters_number_unique UNIQUE (community_id, character_number);

-- Al crear un personaje, toma el siguiente número de su comunidad (la fila de la comunidad queda
-- bloqueada hasta el final de la transacción: dos altas a la vez no se pisan).
CREATE FUNCTION goblins_assign_character_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.character_number IS NULL THEN
    UPDATE communities SET next_character_number = next_character_number + 1
     WHERE id = NEW.community_id
     RETURNING next_character_number - 1 INTO NEW.character_number;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER characters_assign_number
  BEFORE INSERT ON characters
  FOR EACH ROW EXECUTE FUNCTION goblins_assign_character_number();

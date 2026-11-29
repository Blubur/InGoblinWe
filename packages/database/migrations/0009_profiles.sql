-- Perfil global de la cuenta y autoría de las comunidades.
--
-- El perfil es global (decisión del paso 4): nombre público (users.display_name), biografía y
-- firma son los mismos en todas las comunidades. El avatar llegará cuando se elija dónde guardar
-- los archivos. El texto se guarda tal cual; quien lo muestre debe escaparlo.

ALTER TABLE users
  ADD COLUMN bio       text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 1000),
  ADD COLUMN signature text NOT NULL DEFAULT '' CHECK (char_length(signature) <= 300);

-- Quién creó la comunidad. NULL si no se sabe (comunidades anteriores a esta migración) o si la
-- cuenta se elimina. Las comunidades ya existentes se atribuyen a su administrador más antiguo,
-- que es quien la creó salvo que el propietario nombrara a otra persona.
ALTER TABLE communities ADD COLUMN created_by uuid REFERENCES users (id) ON DELETE SET NULL;

UPDATE communities c
   SET created_by = (
     SELECT m.user_id FROM memberships m
      WHERE m.community_id = c.id AND m.role = 'admin'
      ORDER BY m.created_at, m.id
      LIMIT 1
   );

CREATE INDEX communities_created_by_idx ON communities (created_by) WHERE created_by IS NOT NULL;

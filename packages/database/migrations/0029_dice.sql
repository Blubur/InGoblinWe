-- Sistema de dados (documento unificado 16.1). Las tiradas se hacen en el servidor al publicar un
-- mensaje y quedan registradas: no se pueden cambiar ni borrar desde el foro (si se borra el mensaje
-- o el tema, la tirada sigue en el registro, sin enlace).

-- Ajustes de cada comunidad (si no hay fila, los de por defecto).
CREATE TABLE dice_settings (
  community_id      uuid PRIMARY KEY REFERENCES communities (id) ON DELETE CASCADE,
  enabled           boolean NOT NULL DEFAULT true,
  -- Tiradas por mensaje y dados por tirada.
  max_rolls_per_post integer NOT NULL DEFAULT 5 CHECK (max_rolls_per_post BETWEEN 1 AND 20),
  max_dice_per_roll  integer NOT NULL DEFAULT 20 CHECK (max_dice_per_roll BETWEEN 1 AND 100),
  -- Dados propios: [{ "nombre": "destino", "etiqueta": "Destino", "caras": ["Éxito", "Fallo", …] }]
  custom_dice       jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE dice_rolls (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  post_id      uuid,
  topic_id     uuid,
  user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  character_id uuid,
  -- Lo que se pidió (2d6+3, 1d[destino]…) y para qué.
  notation     text NOT NULL CHECK (char_length(notation) BETWEEN 1 AND 100),
  reason       text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  -- Cada término con sus dados: [{ "expresion": "2d6", "signo": 1, "valores": [{ "valor": 4, "cara": "4", "descartado": false }], "subtotal": 6 }]
  result       jsonb NOT NULL,
  -- Suma de los términos numéricos (null si solo hay dados de caras con texto).
  total        integer,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (community_id, post_id) REFERENCES posts (community_id, id) ON DELETE SET NULL (post_id),
  FOREIGN KEY (community_id, topic_id) REFERENCES topics (community_id, id) ON DELETE SET NULL (topic_id)
);

CREATE INDEX dice_rolls_post_idx ON dice_rolls (community_id, post_id) WHERE post_id IS NOT NULL;
CREATE INDEX dice_rolls_recent_idx ON dice_rolls (community_id, created_at DESC);
CREATE INDEX dice_rolls_user_idx ON dice_rolls (community_id, user_id, created_at DESC);

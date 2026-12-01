-- Puntos por publicación, tienda automática e inventarios (documento unificado 16.1). Todo se
-- valida en el servidor y queda registrado: cada cambio de saldo es un movimiento (points_ledger)
-- y cada cambio de inventario también (inventory_movements). Nada se borra del registro.

CREATE TABLE economy_settings (
  community_id      uuid PRIMARY KEY REFERENCES communities (id) ON DELETE CASCADE,
  enabled           boolean NOT NULL DEFAULT false,
  -- Cómo se llaman los puntos en esta comunidad («monedas», «oro»…).
  currency          text NOT NULL DEFAULT 'puntos' CHECK (char_length(currency) BETWEEN 1 AND 30),
  points_per_topic  integer NOT NULL DEFAULT 10 CHECK (points_per_topic BETWEEN 0 AND 100000),
  points_per_reply  integer NOT NULL DEFAULT 5 CHECK (points_per_reply BETWEEN 0 AND 100000),
  -- Como mucho tantos puntos al día por publicar (null: sin límite).
  daily_cap         integer CHECK (daily_cap IS NULL OR daily_cap BETWEEN 0 AND 10000000),
  -- Mínimo de caracteres de texto para que un mensaje dé puntos.
  min_chars         integer NOT NULL DEFAULT 0 CHECK (min_chars BETWEEN 0 AND 10000),
  -- Si los demás miembros pueden ver el saldo y el inventario de cada uno.
  public_inventories boolean NOT NULL DEFAULT true,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES users (id) ON DELETE SET NULL
);

-- Puntos distintos en algunos foros (null: los generales).
CREATE TABLE economy_forum_rules (
  community_id     uuid NOT NULL,
  forum_id         uuid NOT NULL,
  points_per_topic integer CHECK (points_per_topic IS NULL OR points_per_topic BETWEEN 0 AND 100000),
  points_per_reply integer CHECK (points_per_reply IS NULL OR points_per_reply BETWEEN 0 AND 100000),
  PRIMARY KEY (community_id, forum_id),
  FOREIGN KEY (community_id, forum_id) REFERENCES forums (community_id, id) ON DELETE CASCADE
);

-- Saldo de cada miembro (nunca negativo): se cambia siempre junto con su movimiento.
CREATE TABLE points_balances (
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  balance      bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  PRIMARY KEY (community_id, user_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE
);

CREATE TABLE points_ledger (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  amount       bigint NOT NULL CHECK (amount <> 0),
  kind         text NOT NULL CHECK (kind IN ('tema', 'respuesta', 'compra', 'ajuste')),
  -- El mensaje que dio los puntos (tema o respuesta): uno solo por mensaje.
  post_id      uuid,
  item_id      uuid,
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX points_ledger_post_idx ON points_ledger (community_id, post_id) WHERE post_id IS NOT NULL;
CREATE INDEX points_ledger_user_idx ON points_ledger (community_id, user_id, created_at DESC);
CREATE INDEX points_ledger_recent_idx ON points_ledger (community_id, created_at DESC);

CREATE TABLE shop_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id   uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80 AND btrim(name) <> ''),
  description    text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  image_url      text NOT NULL DEFAULT '' CHECK (char_length(image_url) <= 500),
  price          integer NOT NULL DEFAULT 0 CHECK (price BETWEEN 0 AND 100000000),
  -- Existencias (null: sin límite).
  stock          integer CHECK (stock IS NULL OR stock >= 0),
  -- Cuántos puede tener cada miembro (null: sin límite). Los no apilables, como mucho uno.
  per_user_limit integer CHECK (per_user_limit IS NULL OR per_user_limit >= 1),
  stackable      boolean NOT NULL DEFAULT true,
  -- Si se vende en la tienda (si no, solo se entrega desde Administración).
  for_sale       boolean NOT NULL DEFAULT true,
  transferable   boolean NOT NULL DEFAULT true,
  -- Si se puede «usar» (se gasta uno).
  consumable     boolean NOT NULL DEFAULT false,
  position       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (community_id, id)
);

CREATE INDEX shop_items_listing_idx ON shop_items (community_id, position, name);

CREATE TABLE inventory_items (
  community_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  item_id      uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity > 0),
  acquired_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id, item_id),
  FOREIGN KEY (community_id, user_id) REFERENCES memberships (community_id, user_id) ON DELETE CASCADE,
  -- Un artículo que alguien tiene no se puede borrar (se retira de la venta).
  FOREIGN KEY (community_id, item_id) REFERENCES shop_items (community_id, id) ON DELETE RESTRICT
);

CREATE TABLE inventory_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id  uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id       uuid REFERENCES users (id) ON DELETE SET NULL,
  item_id       uuid,
  -- Lo que cambió en el inventario de user_id (+ entra, - sale).
  quantity      integer NOT NULL CHECK (quantity <> 0),
  kind          text NOT NULL CHECK (kind IN ('compra', 'entrega', 'retirada', 'envio', 'recibo', 'uso')),
  -- En las transferencias: la otra persona.
  other_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Nombre del artículo cuando se movió (por si luego cambia o se borra).
  item_name     text NOT NULL,
  note          text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX inventory_movements_user_idx ON inventory_movements (community_id, user_id, created_at DESC);
CREATE INDEX inventory_movements_recent_idx ON inventory_movements (community_id, created_at DESC);

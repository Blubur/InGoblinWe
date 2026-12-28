-- Ruleta del día: un giro cada 24 horas por persona; lo que sale va directo a su inventario. La
-- tirada se hace en el servidor y queda registrada (wheel_spins): no se puede repetir ni borrar.

CREATE TABLE wheel_settings (
  community_id uuid PRIMARY KEY REFERENCES communities (id) ON DELETE CASCADE,
  enabled      boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES users (id) ON DELETE SET NULL
);

-- Las casillas, en orden. Todas tienen la misma probabilidad; un artículo puede ocupar varias.
CREATE TABLE wheel_slots (
  community_id uuid NOT NULL,
  position     integer NOT NULL CHECK (position BETWEEN 0 AND 59),
  item_id      uuid NOT NULL,
  tier         text NOT NULL CHECK (tier IN ('muy_buena', 'buena', 'regular', 'mala', 'muy_mala')),
  PRIMARY KEY (community_id, position),
  FOREIGN KEY (community_id, item_id) REFERENCES shop_items (community_id, id) ON DELETE CASCADE
);

CREATE INDEX wheel_slots_item_idx ON wheel_slots (community_id, item_id);

CREATE TABLE wheel_spins (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES communities (id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  item_id      uuid,
  -- Nombre y clase del artículo cuando salió (por si luego cambia o se borra).
  item_name    text NOT NULL,
  tier         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX wheel_spins_user_idx ON wheel_spins (community_id, user_id, created_at DESC);
CREATE INDEX wheel_spins_recent_idx ON wheel_spins (community_id, created_at DESC);

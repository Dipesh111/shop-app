CREATE SCHEMA IF NOT EXISTS orders;
CREATE TABLE IF NOT EXISTS orders.orders (
  id               SERIAL PRIMARY KEY,
  user_id          INT NOT NULL,
  username         TEXT NOT NULL,
  sku              TEXT NOT NULL,
  quantity         INT NOT NULL,
  unit_price_cents INT NOT NULL,
  total_cents      INT NOT NULL,
  card_last4       TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('PENDING','CONFIRMED','CANCELLED')),
  cancel_reason    TEXT,
  correlation_id   TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders.orders(user_id);

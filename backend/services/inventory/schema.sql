CREATE SCHEMA IF NOT EXISTS inventory;
CREATE TABLE IF NOT EXISTS inventory.products (
  sku         TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  price_cents INT  NOT NULL CHECK (price_cents >= 0),
  stock       INT  NOT NULL CHECK (stock >= 0)
);
CREATE TABLE IF NOT EXISTS inventory.reservations (
  order_id   INT PRIMARY KEY,
  sku        TEXT NOT NULL,
  quantity   INT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('PENDING','RESERVED','REJECTED','RELEASED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

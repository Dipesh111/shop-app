CREATE SCHEMA IF NOT EXISTS payments;
CREATE TABLE IF NOT EXISTS payments.payments (
  id             SERIAL PRIMARY KEY,
  order_id       INT UNIQUE NOT NULL,
  amount_cents   INT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('PROCESSED','FAILED')),
  failure_reason TEXT,
  transaction_id TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

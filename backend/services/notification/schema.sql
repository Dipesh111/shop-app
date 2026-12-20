CREATE SCHEMA IF NOT EXISTS notifications;
CREATE TABLE IF NOT EXISTS notifications.notifications (
  id         SERIAL PRIMARY KEY,
  order_id   INT NOT NULL,
  type       TEXT NOT NULL,
  channel    TEXT NOT NULL DEFAULT 'email',
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'SENT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, type)
);

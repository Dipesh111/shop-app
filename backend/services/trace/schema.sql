CREATE SCHEMA IF NOT EXISTS tracing;
CREATE TABLE IF NOT EXISTS tracing.spans (
  id             BIGSERIAL PRIMARY KEY,
  span_id        TEXT UNIQUE NOT NULL,
  correlation_id TEXT NOT NULL,
  service        TEXT NOT NULL,
  kind           TEXT NOT NULL,
  name           TEXT NOT NULL,
  status         TEXT NOT NULL,
  detail         JSONB NOT NULL DEFAULT '{}',
  started_at_ms  DOUBLE PRECISION NOT NULL,
  duration_ms    DOUBLE PRECISION NOT NULL DEFAULT 0,
  received_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_spans_corr ON tracing.spans(correlation_id);

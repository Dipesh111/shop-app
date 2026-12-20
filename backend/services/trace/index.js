const path = require('path');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { start } = require('../../shared/runtime');
const { wrap } = require('../../shared/http');
const makeLogger = require('../../shared/logger');
const { OtlpExporter, traceIdFor } = require('../../shared/otlp');

// Optional: mirror every span to Jaeger / any OTLP backend (set OTLP_ENDPOINT=http://jaeger:4318)
const exporter = process.env.OTLP_ENDPOINT ? new OtlpExporter(process.env.OTLP_ENDPOINT, makeLogger('trace-service')) : null;

const toSpan = (r) => ({
  spanId: r.span_id, service: r.service, kind: r.kind, name: r.name, status: r.status,
  startedAtMs: r.started_at_ms, durationMs: r.duration_ms, detail: r.detail,
});

// Collects spans that every service publishes to `trace.events` and serves them per correlation id.
start({
  name: 'trace-service',
  port: 8086,
  sqlFile: path.join(__dirname, 'schema.sql'),
  traceHttp: false,

  routes(app) {
    app.get('/traces/:correlationId', wrap(async (req, res) => {
      const { rows } = await db.query(
        'SELECT * FROM tracing.spans WHERE correlation_id = $1 ORDER BY started_at_ms ASC, id ASC',
        [req.params.correlationId]);
      const spans = rows.map(toSpan);
      const end = spans.reduce((m, s) => Math.max(m, s.startedAtMs + s.durationMs), 0);
      res.json({
        correlationId: req.params.correlationId,
        otelTraceId: traceIdFor(req.params.correlationId),
        spanCount: spans.length,
        services: [...new Set(spans.map((s) => s.service))],
        status: spans.some((s) => s.status === 'error') ? 'error' : 'ok',
        durationMs: spans.length ? Math.round(end - spans[0].startedAtMs) : 0,
        spans,
      });
    }));
  },

  consume() {
    return {
      topics: [config.topics.trace],
      trace: false, // never trace the tracer
      handlers: {
        Span: async (event) => {
          const s = event.data;
          const ins = await db.query(
            `INSERT INTO tracing.spans (span_id, correlation_id, service, kind, name, status, detail, started_at_ms, duration_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (span_id) DO NOTHING`,
            [s.spanId, s.correlationId, s.service, s.kind, s.name, s.status, JSON.stringify(s.detail || {}), s.startedAtMs, s.durationMs]);
          if (ins.rowCount && exporter) exporter.enqueue(s);
        },
      },
    };
  },
});

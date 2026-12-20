const crypto = require('crypto');

const hex = (s, n) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);
/** Deterministic OpenTelemetry trace id for a correlation id (tests compute the same value). */
const traceIdFor = (correlationId) => hex(correlationId, 32);

const KIND = { http: 2 /* SERVER */, produce: 4 /* PRODUCER */, consume: 5 /* CONSUMER */ };
const toNs = (ms) => String(BigInt(Math.round(ms * 1e6)));
const str = (key, value) => ({ key, value: { stringValue: String(value) } });

function toOtlpSpan(s) {
  const attributes = [str('correlation.id', s.correlationId), str('shop.span.kind', s.kind), str('shop.span.name', s.name)];
  if (s.detail && s.detail.statusCode) attributes.push({ key: 'http.status_code', value: { intValue: String(s.detail.statusCode) } });
  if (s.detail && s.detail.orderId) attributes.push(str('order.id', s.detail.orderId));
  if (s.kind !== 'http') attributes.push(str('messaging.system', 'kafka'), str('messaging.destination', s.name.split(':')[0]));
  return {
    traceId: traceIdFor(s.correlationId),
    spanId: hex(s.spanId, 16),
    name: `${s.service}: ${s.name}`,
    kind: KIND[s.kind] || 1,
    startTimeUnixNano: toNs(s.startedAtMs),
    endTimeUnixNano: toNs(s.startedAtMs + Math.max(s.durationMs, 0.001)),
    attributes,
    status: { code: s.status === 'error' ? 2 : 1 },
  };
}

/** Batches spans and ships them to an OTLP/HTTP endpoint, e.g. http://jaeger:4318 */
class OtlpExporter {
  constructor(endpoint, log) {
    this.url = `${endpoint.replace(/\/$/, '')}/v1/traces`;
    this.log = log;
    this.queue = [];
    setInterval(() => this.flush(), 1000).unref();
  }

  enqueue(span) {
    this.queue.push(span);
    if (this.queue.length >= 200) this.flush();
  }

  async flush() {
    if (!this.queue.length) return;
    const batch = this.queue.splice(0, this.queue.length);
    const byService = {};
    for (const s of batch) (byService[s.service] = byService[s.service] || []).push(toOtlpSpan(s));
    const body = {
      resourceSpans: Object.entries(byService).map(([service, spans]) => ({
        resource: { attributes: [str('service.name', service)] },
        scopeSpans: [{ scope: { name: 'shop-trace-bridge' }, spans }],
      })),
    };
    try {
      const r = await fetch(this.url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) this.log.warn('OTLP export rejected', { status: r.status });
    } catch (e) {
      this.log.warn('OTLP export failed', { error: e.message });
    }
  }
}

module.exports = { OtlpExporter, traceIdFor };

const fs = require('fs');
const { randomUUID } = require('crypto');
const { Kafka, logLevel } = require('kafkajs');
const config = require('./config');
const makeLogger = require('./logger');

const now = () => performance.timeOrigin + performance.now(); // ms with microsecond precision
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// PEM from env (\n escaped) or from a file path in <NAME>_FILE
function pem(name) {
  if (process.env[name]) return process.env[name].replace(/\\n/g, '\n');
  const file = process.env[`${name}_FILE`];
  return file ? fs.readFileSync(file, 'utf8') : undefined;
}

function kafkaConfig(clientId) {
  const ca = pem('KAFKA_CA');
  const cert = pem('KAFKA_CERT');
  const key = pem('KAFKA_KEY');
  const ssl =
    process.env.KAFKA_SSL === 'true' ? (ca || cert || key ? { ca: ca && [ca], cert, key } : true) : false;
  const sasl = process.env.KAFKA_SASL_USERNAME
    ? {
        mechanism: process.env.KAFKA_SASL_MECHANISM || 'scram-sha-256',
        username: process.env.KAFKA_SASL_USERNAME,
        password: process.env.KAFKA_SASL_PASSWORD,
      }
    : undefined;
  return {
    clientId,
    brokers: (process.env.KAFKA_BROKERS || 'kafka:9092').split(','),
    ssl,
    sasl,
    logLevel: logLevel.WARN,
    connectionTimeout: 10000,
    retry: { retries: 8, initialRetryTime: 300 },
  };
}

/**
 * Publishes/consumes domain events and emits trace spans to `trace.events`.
 * Every event carries: eventId, type, occurredAt, correlationId, orderId, source, data
 * and the Kafka headers x-correlation-id / x-event-type / x-source-service.
 */
class Messaging {
  constructor(service) {
    this.service = service;
    this.log = makeLogger(service);
    this.kafka = new Kafka(kafkaConfig(service));
    this.producer = this.kafka.producer({ allowAutoTopicCreation: false });
  }

  async connect() {
    await this.ensureTopics();
    await this.producer.connect();
  }

  async ensureTopics() {
    const admin = this.kafka.admin();
    await admin.connect();
    try {
      const existing = await admin.listTopics();
      const missing = Object.values(config.topics).filter((t) => !existing.includes(t));
      if (missing.length) {
        await admin.createTopics({
          waitForLeaders: true,
          topics: missing.map((topic) => ({
            topic,
            numPartitions: Number(process.env.KAFKA_PARTITIONS || 2),
            replicationFactor: Number(process.env.KAFKA_REPLICATION || 1),
          })),
        });
      }
    } catch (e) {
      this.log.warn('Could not auto-create topics (create them manually if missing)', { error: e.message });
    } finally {
      await admin.disconnect();
    }
  }

  /** Fire-and-forget trace span. */
  span({ correlationId, kind, name, status = 'ok', startedAtMs, durationMs = 0, detail = {} }) {
    if (!correlationId) return;
    const span = {
      spanId: randomUUID(), correlationId, service: this.service, kind, name, status,
      startedAtMs: startedAtMs ?? now(), durationMs, detail,
    };
    const envelope = {
      eventId: span.spanId, type: 'Span', occurredAt: new Date().toISOString(),
      correlationId, source: this.service, data: span,
    };
    this.producer
      .send({ topic: config.topics.trace, messages: [{ key: correlationId, value: JSON.stringify(envelope) }] })
      .catch((e) => this.log.warn('trace publish failed', { error: e.message }));
  }

  async publish(topic, { type, orderId, correlationId, data }) {
    const event = {
      eventId: randomUUID(), type, occurredAt: new Date().toISOString(),
      correlationId, orderId, source: this.service, data,
    };
    const t0 = now();
    await this.producer.send({
      topic,
      messages: [{
        key: String(orderId ?? event.eventId),
        value: JSON.stringify(event),
        headers: { 'x-correlation-id': correlationId, 'x-event-type': type, 'x-source-service': this.service },
      }],
    });
    this.span({
      correlationId, kind: 'produce', name: `${topic}:${type}`,
      startedAtMs: t0, durationMs: now() - t0, detail: { orderId, eventId: event.eventId },
    });
    return event;
  }

  async consume({ groupId, topics, handlers, trace = true }) {
    const consumer = this.kafka.consumer({ groupId });
    await consumer.connect();
    await consumer.subscribe({ topics, fromBeginning: true });
    await consumer.run({
      eachMessage: async ({ topic, message }) => {
        let event;
        try {
          event = JSON.parse(message.value.toString());
        } catch {
          return this.log.warn('Skipping malformed message', { topic });
        }
        const handler = handlers[event.type];
        if (!handler) return; // not interested in this event type
        const t0 = now();
        let status = 'ok';
        const detail = { orderId: event.orderId, eventId: event.eventId, from: event.source };
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            await handler(event);
            status = 'ok';
            break;
          } catch (e) {
            status = 'error';
            detail.error = e.message;
            this.log.error('Handler failed', { type: event.type, attempt, error: e.message });
            await sleep(500 * attempt);
          }
        }
        // After 3 failures the message is skipped (a real system would use a DLQ topic).
        if (trace) {
          this.span({
            correlationId: event.correlationId, kind: 'consume', name: `${topic}:${event.type}`,
            status, startedAtMs: t0, durationMs: now() - t0, detail,
          });
        }
      },
    });
    return consumer;
  }
}

module.exports = { Messaging, now, sleep };

const db = require('./db');
const { Messaging, sleep } = require('./kafka');
const { createApp, errorHandler } = require('./http');
const makeLogger = require('./logger');

async function retry(fn, label, log, attempts = 40, delayMs = 3000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts) throw e;
      log.warn(`${label} not ready (attempt ${i}/${attempts})`, { error: e.message });
      await sleep(delayMs);
    }
  }
}

/**
 * Boots a service: schema -> seed -> Kafka -> HTTP routes -> consumers -> listen.
 * options: { name, port, sqlFile, seed(), routes(app, ctx), consume(ctx), useKafka, traceHttp }
 */
async function start(opts) {
  const { name, port, sqlFile, seed, routes, consume, useKafka = true, traceHttp = true } = opts;
  const log = makeLogger(name);

  if (sqlFile) {
    await retry(() => db.init(sqlFile), 'Postgres', log);
    if (seed) await seed();
  }

  let messaging;
  if (useKafka) {
    messaging = new Messaging(name);
    await retry(() => messaging.connect(), 'Kafka', log);
  }

  const app = createApp({ service: name, messaging, traceHttp, healthCheck: sqlFile ? () => db.query('SELECT 1') : undefined });
  const ctx = { app, messaging, log };
  if (routes) routes(app, ctx);
  app.use(errorHandler(log));

  if (consume) {
    const cfg = consume(ctx);
    await messaging.consume({ groupId: `${name}-group`, ...cfg });
  }

  app.listen(port, () => log.info(`${name} listening`, { port }));

  const shutdown = async () => {
    log.info('shutting down');
    await db.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { start };

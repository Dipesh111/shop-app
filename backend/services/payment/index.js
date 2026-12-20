const path = require('path');
const { randomUUID } = require('crypto');
const db = require('../../shared/db');
const config = require('../../shared/config');
const { sleep } = require('../../shared/kafka');
const { start } = require('../../shared/runtime');

const T = config.topics;
const DELAY = Number(process.env.PAYMENT_DELAY_MS || 300);
// Test cards (last 4 digits)
const DECLINES = { '0002': 'card_declined', '9995': 'insufficient_funds' };

start({
  name: 'payment-service',
  port: 8084,
  sqlFile: path.join(__dirname, 'schema.sql'),

  consume({ messaging }) {
    return {
      topics: [T.inventory],
      handlers: {
        StockReserved: async (event) => {
          const { totalCents, cardLast4 } = event.data;
          await sleep(DELAY); // simulate gateway latency
          const failure = DECLINES[cardLast4];
          const txId = failure ? null : `txn_${randomUUID().slice(0, 12)}`;
          const ins = await db.query(
            `INSERT INTO payments.payments (order_id, amount_cents, status, failure_reason, transaction_id)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT (order_id) DO NOTHING`,
            [event.orderId, totalCents, failure ? 'FAILED' : 'PROCESSED', failure || null, txId]);
          if (!ins.rowCount) return; // duplicate delivery
          await messaging.publish(T.payments, {
            type: failure ? 'PaymentFailed' : 'PaymentProcessed',
            orderId: event.orderId, correlationId: event.correlationId,
            data: failure ? { reason: failure, amountCents: totalCents } : { transactionId: txId, amountCents: totalCents },
          });
        },
      },
    };
  },
});
